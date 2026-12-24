# Wave 08: Rules and presets

|                 |                                                                                                                                                                                                                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Owner answers applied (detectors run on the model, not on code). Ready to run after Waves 3, 6 and 7                                                                                                                                                                                                                                   |
| **Branch**      | `feat/w08-rules-and-presets`, from `main` after Wave 7 is merged                                                                                                                                                                                                                                                                       |
| **Size**        | L. **Split point:** 8a is the registry, the checklist migration, presets, settings and the Rules page (steps 2, 3 and 5); 8b is the detectors with their fixtures and the overlay rows (steps 4 and 6). 8a leaves dp with the same checks as before in one place; 8b adds what is new. Write "8a built" in the README table in between |
| **Release**     | 0.11.0 (with Waves 6, 7, 31)                                                                                                                                                                                                                                                                                                           |
| **Depends on**  | Wave 3 (reference entries to link), Wave 6 (Findings, acknowledgements), Wave 7 (coupling numbers and cycles from the model)                                                                                                                                                                                                           |
| **Owner items** | 18, and 21 for anti-patterns found from the model and the code ([README.md](README.md#where-each-item-went))                                                                                                                                                                                                                           |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

This wave gives dp one set of named checks:

- grouped into presets that a team switches on;
- including anti-patterns that dp detects by itself;
- including the missing-field warnings of each C4 level (MOD-16): adding an object needs only its structure, and what is missing is a warning, never a refusal;
- each linked to its reference entry and saying what it could not check.

No rule ever blocks a save. A read-only `dp checklist` lists the checklist from the command line.

## Owner requests covered

> - Any implementations of architecture validation and pre-sets.
> - Think if you can think through ways to track if any anti-patterns is occuring with telemetry or other ways?

This wave covers "other ways": the model and the code. Finding anti-patterns from telemetry is a planned feature with no release.

## What exists today [Fact]

**Checklist rules (REC-05)**

- 16 rules, written as code (`src/core/checklistRules.ts:65-168`, `checkRules` up to `:189`; ids in `CHECKLIST_RULES`, `src/shared/types.ts:705-722`).
- Two starter lists (`src/core/checklist.ts:85-134`).
- REC-05 says these rules are fixed and can only be skipped.

**Model errors and `dp check`**

- Model errors block any save that adds an error (`src/core/validate.ts:28-39`, `:42-150`; `src/core/project.ts:169-170`).
- `dp check` reports errors and warnings (`src/core/cliReports.ts:25-62`), and `--strict` fails on warnings (`src/cli.ts:393-405`).
- There are no presets, and no way to switch one rule off.

**Pieces the detectors can use**

- `diagramLints` feeds only BMO's challenge task (`src/assistant/runTask.ts:225-241`).
- The settings pattern to copy: the sidecar's cleaned settings blocks (`src/core/designPerspectivesFile.ts`).
- The several-writers flag (`src/core/catalog.ts:139-144`).
- From earlier waves:
  - the Finding shape, acknowledgements and the Findings UI ([Wave 6](wave-06-review.md), built: `FINDING_RULES` and `modelFindings` in `src/core/findings.ts`, `BOTTLENECK_DEPENDENTS`, the shared list `ui/src/common/Findings.tsx`, the Findings page and the "Findings" overlay);
  - coupling numbers and cycles, computed from the model (Wave 7);
  - CRUD letters (Wave 4);
  - the reference library (Wave 3).

**Book material** (notes `fundamentals-of-software-architecture-richards-ford.md`)

| Lines      | Material                              |
| ---------- | ------------------------------------- |
| :138, :151 | Entity Trap                           |
| :158       | Big Ball of Mud                       |
| :188, :221 | Sinkhole                              |
| :202-203   | Inter-module caps                     |
| :253       | Shared entity library                 |
| :269-293   | Event loops, swarm, unconsumed events |
| :104-110   | Fitness functions                     |

## Design

1. **The registry** (`src/core/rules/`). Each rule has:
   - an `id` and a `title`;
   - a `category`: c4, structure, data, security, cost or runtime;
   - a `defaultSeverity`, a `params` schema and a `class`;
   - an `explain` text, and a `referenceSlug` linking to its library entry;
   - a `check(ctx)` that returns Findings.

   `ctx` gives the rule the model index, the sidecar, the coupling numbers, the scan evidence and data usage. **No rule reads source code**: they run on the model, so they work for any language. Checking the code against an anti-pattern is BMO's job (Wave 11), with the LLM on.

2. **Migration** (★Q8.2). The 16 checklist rules move into the registry under the same ids, so checklist items keep working. REC-05 is edited in the same change (current-state entry).
   - **Missing fields per C4 level (MOD-16).** Adding an object needs only its structure: its kind, a parent of the right kind, and for a relationship its two ends. A missing field is a warning in `dp check` and a checklist rule, never a refusal. "TBD" counts as present.

     | Object                  | Warned when it has no                                                                                                    |
     | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
     | Person, software system | description                                                                                                              |
     | Container               | technology, or description                                                                                               |
     | Component               | technology, or description                                                                                               |
     | Relationship            | description in the form of a verb phrase ("Uses" alone does not count); at container and component level also technology |

   - The add dialogs ask for the structure and offer the other fields without requiring them. Where an add route refuses today for a missing field, it accepts and the rule warns.
3. **Presets** (★Q8.3), written in code:

   | Preset            | Checks                                                                                                                                                         |
   | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `c4-basics`       | Descriptions, technology, labels other than "Uses", no mixed levels (the MOD-16 warnings above)                                                                |
   | `structure`       | Cycles, layers by tag group, dependency caps, **front end and back end**: a web or mobile container has no relationship to a database (it goes through an API) |
   | `data`            | Several writers, a shared database, paths to sensitive data                                                                                                    |
   | `microservices`   | A shared database, chatty pairs, long synchronous chains, too many services                                                                                    |
   | `event-driven`    | Event loops, topics nobody reads                                                                                                                               |
   | `security-basics` | External-facing containers, sensitive data on technology tagged unencrypted                                                                                    |
   - The sidecar holds `rules: {presets: [...], overrides: {id: {severity?, params?, off?}}}`, cleaned like `work.severity`.
   - Turning a rule off is an edit, so it shows in diffs (the edit permission on the version shown: `edit`, or `draft.edit` in a draft). `c4-basics` is on by default.
   - The front-end rule is also explained on the help card and shown in the demo.

4. **Detectors**, each with its class. Every detector reports what it could not check.
   - **computed:**
     - cycles between containers or components (Wave 7's cycles; the limits for Ca and Ce also live here, as rule parameters). What Wave 7 leaves to this wave: a loop through containers of two systems shows once on the landscape and once on each container diagram, so one problem can come up to three times; a cycle's `outside` members stand there for a whole system or container, inside which the loop may not close; cycles hold no people; and Ca counts other things than the bottleneck finding of Wave 6 (`OTHER_COUNTS` in `src/shared/metricFigures.ts`), so a limit on Ca and that finding can disagree about one element;
     - a shared database (two or more containers write the same store or asset);
     - a god component (fan-in and fan-out both above their thresholds);
     - a chatty pair (N or more relationships between two containers);
     - a long synchronous chain in a flow;
     - a UI → database line;
     - too many services in one system;
     - an event loop (topic writes and reads that form a cycle);
     - a topic nobody reads.
   - **heuristic, shown as hints** (Q8.5):
     - an Entity Trap name (ends in Manager, Supervisor, Controller, Handler, Engine or Processor);
     - architecture by implication (containers with no decision).
   - **More candidates, each for this wave to take or leave:**
     - _Into `c4-basics`:_ a container with no technology; a line with no protocol or technology; a label that ends in a preposition (heuristic); an acronym with no explanation (heuristic); a container diagram that uses deployment words (heuristic).
     - _Into `structure`:_ a container whose technology names runtimes that cannot share a process (heuristic).
     - _Into `microservices`:_ synchronous lines between containers whose scalability characteristics differ a lot (computed from Wave 9's ratings, when present). "About 12 services sharing one database" is a starting value for the shared-database parameter, not a measured figure.
     - _Not computable from the model, so not built here:_ cross-service transactions and business logic on a gateway. They need code or a person, so they stay with BMO's review (Wave 11).
5. **Silencing** (★Q8.4). A finding is silenced by acknowledging it (Wave 6), and `dp check` counts the acknowledged ones. Nothing blocks a save (★Q8.1).
6. **Surfaces.**
   - A Rules page (`p=rules`): preset switches; rules with their counts and severities; the Findings list, each linked to its reference entry.
   - The "Findings" overlay of Wave 6 shows the new findings too.
   - `dp check --preset <name> --fail-on warn|error`.
   - A CI example.
   - **`dp checklist`** (read-only): lists the checklist items with their state and the answer, as text or `--json`. It never fails (exit code 0) and changes nothing; ticking and answering stay in the UI.
   - Rules and findings hide objects hidden from the person by their role ([Wave 19](wave-19-lenses-for-roles.md)).
7. **Fitness-function export** (generating architecture tests for other tools) is an idea, not planned.

## Determinism

Each rule states its class: computed or heuristic. Heuristic findings are shown as hints.

## Owner answers

The owner answered Part A and left Part B blank, so every Q below uses its recommendation ([the questions section below](#questions-options-and-answers)).

- **Q8.1:** no. Rules make findings for the UI and `dp check`; they never block a save. Required fields per level are warnings, not refusals (MOD-16).
- **Q8.2:** yes. The checklist's 16 rules move into one registry with the same ids; REC-05 is edited to say so. The checklist items are reviewed again on the 1.0.0 checklist.
- **Q8.3:** C4 basics on by default; the other presets opt-in.
- **Q8.4:** silencing is acknowledging with a reason; `dp check` counts acknowledged findings.
- **Q8.5:** heuristic detectors shown as hints only.
- **Q8.6:** style templates later (an idea).
- **Model-based detectors stay in 1.0.0** (feature L); telemetry-based detection is a planned feature. Checks of a software architecture's security characteristics stay; security architecture as a discipline is later.
- Q8.1 to Q8.6 hold as recommended. Two changes follow from the other answers: the "zone of pain or uselessness" detector is gone (it needs abstractness, which needs a parser), and the thresholds for coupling that Wave 7 does not carry become parameters of rules here.
- **Front end and back end:** a preset rule, a help-card paragraph and a demo example.
- **`dp checklist`:** read-only listing, text or JSON, never fails.
- **Vision:** feature L (anti-pattern detection). The Security basics and Data presets touch data; a preset reads only the model, which has no deployment diagrams until after 1.0.0.

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### ★Q8.1 Can a rule ever block a save?

**Analysis** [Fact]. Model errors block any save that adds an error (`src/core/validate.ts:28-39`, `src/core/project.ts:169-170`).

**Recommended.** No. Rules make findings for the UI and `dp check` only. CI fails through `dp check --strict` or `--fail-on`.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: rules never block a save.

### ★Q8.2 Move the checklist's rules into the registry?

**Analysis** [Fact]

- 16 checklist rules exist as code (`src/core/checklistRules.ts:65-168`).
- REC-05 says those rules are fixed and can only be skipped.

**Recommended.** Yes. One registry with the same ids, so checklist items keep working. This amends REC-05 in a new decision entry.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: the checklist's 16 rules move into one registry with the same ids, and REC-05 is edited.

### ★Q8.3 Presets, and which are on by default

**Proposed.** Rule packs, written in code:

| Preset              | Rules                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| **C4 basics**       | Descriptions, technology, labels that aren't "Uses", no mixed levels (from the C4 checklist ideas) |
| **Structure**       | Cycles, layers by tag group, caps on dependencies                                                  |
| **Data**            | Several writers, a shared database, paths to sensitive data                                        |
| **Microservices**   | A shared database, chatty pairs, long synchronous chains, too many services                        |
| **Event-driven**    | Event loops, topics nobody reads                                                                   |
| **Security basics** | External-facing containers, sensitive data on technology tagged unencrypted                        |

The sidecar holds which presets are on, plus the severity and settings of each rule.

**Recommended.** C4 basics on by default; the others opt-in.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: C4 basics on by default, the others opt-in. The 'zone of pain or uselessness' detector is gone (it needs abstractness). The Data and Security basics presets stay.

### ★Q8.4 Silencing a finding

**Recommended.** Silencing means acknowledging the finding with a reason (★A5).

- Anyone with `edit` on the version shown can do it (`draft.edit` in a draft).
- `dp check` output counts acknowledged findings, for example "3 acknowledged".

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: silencing is acknowledging with a reason; `dp check` counts acknowledged findings.

### Q8.5 Heuristic detectors

**Recommended.** Shown as hints only, for example:

- names that look like the Entity Trap;
- "architecture by implication": containers with no decision.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: heuristic detectors show as hints only.

### Q8.6 Style templates

**Analysis.** Style templates would be starter models for a style, such as "layered" or "microservices".

**Recommended.** Later (an idea).

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: style templates later (an idea).

## Stop and ask if

- ★Q8.1 wants rules that block saves.
- ★Q8.2 wants the checklist kept separate.
- A migration step would change what an existing checklist item shows.
- A required-field rule would have to refuse a save.

## Steps and agents

| #   | Step                                                                                                          | Agent · model            | Files                                                                                                                                                                                                                        | Done when                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor                                                                                                     | Explore · Haiku          | The files above                                                                                                                                                                                                              | Anchors confirmed                                                                                                                  |
| 2   | Registry design and checklist migration                                                                       | general-purpose · Opus   | `src/core/rules/` (new), `checklistRules.ts`, `checklist.ts`, `cliReports.ts`, `types.ts`                                                                                                                                    | Every checklist item gives the same result before and after                                                                        |
| 3   | Presets, sidecar settings, CLI flags, `dp checklist`, per-level missing-field rules and the add-dialog change | general-purpose · Sonnet | `rules/presets.ts`, `designPerspectivesFile.ts`, `src/server/routes/sidecar.ts`, `src/cli.ts`, `auth.ts`, `modelEdits.ts`, the add dialogs                                                                                   | Overrides validated; ROUTE_RULES added; an object with only its structure is accepted and warned about; `dp checklist` never fails |
| 4   | Detectors                                                                                                     | general-purpose · Sonnet | `src/core/rules/*.ts`                                                                                                                                                                                                        | Each passes its fixtures; `couldNotCheck` filled in                                                                                |
| 5   | Rules page and overlay                                                                                        | general-purpose · Sonnet | `ui/src/pages/RulesPage.tsx` (new), `ui/src/common/Findings.tsx`, `colourOverlays.ts`                                                                                                                                        | Works by keyboard; links to reference entries                                                                                      |
| 6   | Fixture tests (not the step 4 author)                                                                         | general-purpose · Sonnet | `tests/unit/rules*.test.ts`, `tests/browser/rules.spec.ts`                                                                                                                                                                   | Tests as listed below                                                                                                              |
| 7   | Docs and CI example                                                                                           | general-purpose · Haiku  | decisions.md, the review file (notes for the release entry, not the CHANGELOG), README, CLAUDE.md, `demo/ci-examples/`, the help card and demo (front end and back end), the demo tour (one preset on, one detector finding) | All docs updated                                                                                                                   |
| 8   | Review                                                                                                        | main session             | —                                                                                                                                                                                                                            | `/code-review` (high) findings fixed                                                                                               |

## Required in this wave

- **Routes.** `PUT /api/rules-settings`, or the sidecar route it extends, needs a `ROUTE_RULES` entry: the `edit` permission (`draft.edit` in a draft).
- **Hub.** Settings per project. `dp checklist` and the Rules page need `open`; changing checklist answers needs `checklist`.
- **Read-only mode.** No changes to settings.
- **Model data.** The sidecar's `rules` settings need units, diff labels with field detail (not only "setting changed"), merge and `dp diff`.
- **Static export.** It includes the findings list, read-only.

## Tests

- **Detectors.** Each one on a fixture where it should find something and one where it shouldn't, including what it reports it could not check.
- **Settings.** Presets on and off; overrides of severity, params and off.
- **Checklist migration.** The checklist results are identical before and after.
- **`dp check`.** Exit codes with `--preset` and `--fail-on`.
- **Acknowledgements.** Acknowledging a finding silences it.
- **MOD-16.** Adding a person, system, container, component and relationship with only structure succeeds; each missing field gives its warning; "TBD" clears it; "Uses" alone does not count as a relationship description.
- **Front end and back end.** A web container with a line to a database is flagged; one that goes through an API is not.
- **`dp checklist`.** Lists items as text and JSON, exit code 0 whatever the state, changes no file.
- **Browser.** The Rules page.

## Docs

- **New decision entry:** the registry; presets; rules never block a save; REC-05 is edited. MOD-16 (required fields per C4 level) is recorded as a new entry. Release-checklist line: review REC-05 and the checklist items before 1.0.0.
- **README:** rules and presets.
- **CLAUDE.md:** `src/core/rules/`.
- **The review file** (not the CHANGELOG, which the release change writes): this wave's entries.
- **`docs/determinism.md`:** rows for this wave.

## Out of scope

- BMO's anti-pattern review (Wave 11).
- Telemetry rules (planned feature).
- Starter models per architecture style (Q8.6).
- Exporting fitness functions.
- Typed triggers for decisions (planned; they use this wave's registry).

## Start prompt

```
Run Wave 08 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-08-rules-and-presets.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
