# Wave 31: Design review by hand

|                 |                                                                                                                                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned. Ready to run: Waves 3, 6 and 8 are built                                                                                                                                                                                                                                 |
| **Branch**      | `feat/w31-design-review`, from `main`                                                                                                                                                                                                                                             |
| **Size**        | S–M                                                                                                                                                                                                                                                                               |
| **Release**     | 0.11.0 (with Waves 6, 7, 8). Runs last in the group                                                                                                                                                                                                                               |
| **Depends on**  | [Wave 3](wave-03-review.md) (the library of patterns and anti-patterns), [Wave 6](wave-06-review.md) (findings and acknowledgements, built), [Wave 8](wave-08-review.md) (the rules, their presets and the detectors, built). [Wave 11](wave-11-bmo-reviews.md) later adds BMO to the same page |
| **Owner items** | "System design review: an LLM or a manual method must be supported", needed before 1.0.0                                                                                                                                                                                          |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A person reviews a design by hand, without an LLM: they pick what to check (library entries, findings, rules) for a scope, answer each row, and the results are kept as checklist items, comments or acknowledgements that the team shares through git. A "Design review" starter list gives a first set of rows. "Live" means the current model (main) and the code folder now. Wave 11 later lets BMO propose answers on the same page.

## What exists today [Fact; re-anchor first]

- The checklist (REC-05): items with a kind, a section, a status, an answer typed by a person, a target, and an optional rule dp checks (`src/core/checklist.ts`, `ChecklistItem` in `src/shared/types.ts`); shipped starter lists (`STARTERS`); one file per item after the pre-wave batch (C-10).
- Comments, ideas and questions on any object or diagram (REC-01).
- After Waves 3, 6 and 8: the reference library, findings with acknowledgements, and a rule registry with presets and anti-pattern detectors.

## Design [Proposal]

1. **A Review page** (`p=review`, a page over the diagram, like Decisions). "Start a review": choose a scope (the whole model, a system, a container, or a draft), then pick rows from three lists: library entries (Wave 3), open findings (Wave 6) and rules (Wave 8), or add the "Design review" starter list.
2. **A review is checklist items.** Starting it adds one item per row in a checklist section named "Design review: <scope>". No new file kind: the items follow REC-05's storage and are shared through git.
3. **Each row is answered** with one verdict, `present`, `possible`, `not found` or `can't tell`, and a note. A new optional `verdict` field on a checklist item holds it (an additive change to dp's own file). A row that is a rule shows the rule's computed result beside the person's verdict; a row that is a finding shows its evidence.
4. **Results on a button press:** a `present` or `possible` row can become a comment on its target object ("Turn into a comment"), an open checklist task ("Follow up"), or, for a finding, an acknowledgement (Wave 6). Nothing is written without the press.
5. **"Live":** a review of main reads the current model and the code folder now; a review of a draft reads that draft. A row whose target is gone is marked, as other checklist items are.
6. **The "Design review" starter list** ships in `STARTERS`: about 12 rows in plain words covering structure, data, coupling, failure, security and decisions (for example "Each container has an owner", "Each data store has one writer or a stated reason", "Each call to an external system has a stated failure behaviour", "Each decision lists the options it rejected"). Rows that dp can check carry a rule. The wording is reviewed by a person before the wave merges.
7. **Permissions:** `checklist` to start and answer a review; `comment` to turn a row into a comment; acknowledging a finding needs what Wave 6 requires.
8. **Read-only listing:** `dp checklist` (Wave 8) lists review rows with their verdicts.
9. **The demo:** the tour gains a stop that starts a review of one container with the starter list and turns one row into a comment.

## Determinism

| Output                                                 | Class                          |
| ------------------------------------------------------ | ------------------------------ |
| Rule results beside a row, the row lists               | computed                       |
| A person's verdicts                                    | a person's answer, not a class |
| Nothing here uses BMO (Wave 11 adds proposed verdicts) | —                              |

## Questions, options and answers

None open. Settled: a Review page by hand with a "Design review" starter list; Wave 11 adds BMO to the same page; "live" means the current model and code.

## Stop and ask if

- Holding a verdict on a checklist item would break REC-05's rule that a rule item is never ticked by hand (then a verdict sits beside the rule, never replacing it).
- A review needs its own file instead of checklist items.

## Steps and agents

| #   | Step                                                                       | Agent · model            | Files                                                                               | Done when                                              |
| --- | -------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 1   | Re-anchor                                                                  | Explore · Haiku          | `src/core/checklist.ts`, `src/shared/rules.ts`, `src/core/rules/`, Wave 3, 6 and 8 code, `ui/src/pages/` | Anchors confirmed                                      |
| 2   | The verdict field, starting a review, the result actions, the starter list | general-purpose · Sonnet | `checklist.ts`, `src/shared/types.ts`, `src/server/routes/checklist.ts`, `auth.ts`  | Additive format change; old files load                 |
| 3   | The Review page                                                            | general-purpose · Sonnet | `ui/src/pages/ReviewPage.tsx` (new), `useNavigation.ts`, `useChecklist.ts`          | Keyboard reachable; `cd ui && npm run build` committed |
| 4   | Tests (not the authors of 2 and 3)                                         | general-purpose · Sonnet | `tests/unit/review.test.ts`, `tests/browser/review.spec.ts`                         | As listed below                                        |
| 5   | Docs and demo                                                              | general-purpose · Sonnet | as in Docs                                                                          | All docs updated                                       |
| 6   | Review                                                                     | the wave agent           | —                                                                                   | `/code-review` (high) findings fixed                   |

## Required in this wave

- New non-GET routes have `ROUTE_RULES` entries (`checklist`; `comment` for turning a row into a comment).
- Works in a hub and with `--read-only` (read-only shows reviews, refuses changes).
- Byte-stable item files.
- Static export: reviews follow the checklist (out by default).
- The public-surface snapshot gains the routes and the `verdict` field.

## Tests

- Starting a review adds one item per row in its section; the starter list adds its rows once.
- Verdicts and notes save and reload; an item file without `verdict` still loads.
- A rule row shows its result; a row whose target is gone is marked.
- "Turn into a comment", "Follow up" and acknowledge each write exactly one thing and only on the press.
- A person without `checklist` cannot start or answer; without `comment` cannot turn a row into a comment.
- Browser: start a review on the demo with the starter list, answer two rows, turn one into a comment.

## Docs

- **decisions.md:** edit REC-05 (reviews as checklist items, the verdict, the starter list). Current state only.
- **README** feature list, **`.claude/CLAUDE.md`** code map (`ReviewPage.tsx`), **demo/README.md** (tour stop), **manual-test-plan** (a review walked by hand on the demo), **docs/determinism.md** (a row), **docs/release-1.0.0-checklist.md** (walk a review by hand and, after Wave 11, with BMO).
- The wave's review file, with the notes for the release entry.

## Out of scope

- BMO's proposed verdicts (Wave 11).
- Scores or grades for a design.
- Reviews of observed calls (System Testing) or of telemetry.

## Start prompt

```
Run Wave 31 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-31-design-review.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
