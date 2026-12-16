# Wave 30: BMO evaluation and harness

|                 |                                                                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned. Ready to run after Wave 1                                                                                                                                                     |
| **Branch**      | `feat/w30-bmo-evaluation`, from `main`                                                                                                                                                 |
| **Size**        | M                                                                                                                                                                                      |
| **Release**     | 0.8.0 (with Waves 1, 2, 25). Runs right after Wave 1                                                                                                                                   |
| **Depends on**  | [Wave 1](wave-01-grounded-bmo.md): the answer shape with citations, the citation checker, the fixed templates and packs, and its real-run gate (which becomes this wave's first cases) |
| **Owner items** | "Testing/Evaluation BMO" and "Harness Engineering", both needed before 1.0.0                                                                                                           |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

dp can measure whether BMO's answers are grounded, and whether a change to a prompt, a pack or a model makes them better or worse. A fixed set of cases per BMO task runs with canned answers in CI and with a real model on request, and is scored only on what dp can check. `docs/determinism.md` gains a "BMO harness" section that names every guide (what steers the model before it answers) and every sensor (what checks its answer after), with the gaps.

## What exists today [Fact; re-anchor first]

- Eight BMO tasks (`src/assistant/tasks.ts`); every run is previewed, and a run is refused unless the preview's hash matches (`runTask.ts`, COD-08).
- `fakeBackend.ts` gives canned answers for tests only. Unit tests check prompts and validators, not answer quality.
- Wave 1 adds the answer shape (statements with citations, a list of what was not shown), the citation checker (accepted, held back, forged) and labels; its real-run gate is one real run through a route a person uses.
- No real model has answered through dp before Wave 1's gate (manual test plan U1 to U3).
- Runs with a provider are written to `.dp/bmo/runs/` (`providerBackend.ts`).

## Design [Proposal]

1. **Case files** in `tests/bmo-eval/cases/<task>/<case>.json`, against the demo model and its sample code (fixed fixtures):
   - the selectors of the run (task, object ids, diagram, lens, question);
   - the expected cited facts: the ids, files or decisions a good answer must cite;
   - the expected unknowns: what the pack leaves out, which the answer must list as "not shown";
   - forbidden claims: ids or names that are not in the pack (a citation to one is forged).
     Scoring uses ids and citations only, never wording.
2. **The runner:** `dp bmo eval [--task T] [--case C] [PATH]`.
   - With the fake backend (default in CI): each case has canned answers, including bad ones (a forged citation, a missing unknown, a cut-off reply), so the scorer itself is tested.
   - With the configured backend: `dp bmo eval --preview` builds every prompt, writes them and one combined hash (the prompts do not depend on each other's replies, so all can be shown first); `dp bmo eval --yes-send HASH` sends exactly those. It prints the estimated size first and sends nothing without the hash.
   - Score per case: citations accepted, held back, forged; expected facts cited or missed; unknowns listed or missed; reply complete or cut off. A summary per task and per model.
   - Reports go to `.dp/bmo/eval/<time>.json` and a Markdown summary on the terminal (outside git: real answers and model names stay on the machine). [Proposal] A person may copy a summary into a review file.
3. **First cases:** Wave 1's real-run gate becomes two cases (one text task, one import task); Wave 25's handoff round trip becomes a case for the handoff route when Wave 25 lands.
4. **Later waves add cases** for their tasks: 11 (anti-pattern and decision checks), 14b (whether the word index improves the cited facts), 15, 20, 22, 29 ("Send this call to BMO"), 33 (split runs). The README's rules say so.
5. **The harness section** in `docs/determinism.md`: each guide (fixed templates, packs and their budgets, the file gate, redaction, the window rule) and each sensor (output validators, the citation checker, the preview hash, these cases), with its file, what it catches, and the gaps found. Kept short: a harness grows only when a model repeats a mistake.
6. **CI:** `npm test` runs the eval with the fake backend (no network); the real-model run is a manual release step (the 1.0.0 checklist's "a real run per provider").

## Determinism

| Output                   | Class    |
| ------------------------ | -------- |
| The score, the reports   | computed |
| The answers being scored | proposed |

## Questions, options and answers

None open. Settled: evaluation cases with a runner (fake backend in CI, a real model on request), and the harness as a section of `docs/determinism.md`.

## Stop and ask if

- Wave 1's answer shape has no structured citations or "not shown" list, so a score would have to read wording.
- A real-model run would send anything that was not in the combined preview.

## Steps and agents

| #   | Step                                                                  | Agent · model                   | Files                                                                             | Done when                                  |
| --- | --------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------ |
| 1   | Re-anchor                                                             | Explore · Haiku                 | `src/assistant/` (tasks, runTask, fakeBackend, providerBackend), Wave 1's checker | Anchors confirmed                          |
| 2   | Case format, scorer, runner, combined preview and hash, `dp bmo eval` | general-purpose · Opus          | `src/assistant/eval.ts` (new), `src/cli.ts`                                       | The scorer catches every bad canned answer |
| 3   | Cases for the eight tasks on the demo model                           | general-purpose · Sonnet        | `tests/bmo-eval/cases/`                                                           | Each task has at least two cases           |
| 4   | Tests (not the authors of 2 and 3)                                    | general-purpose · Sonnet        | `tests/unit/bmo-eval.test.ts`, `cli-bmo.test.ts`                                  | As listed below                            |
| 5   | Harness section and docs                                              | general-purpose · Sonnet        | `docs/determinism.md`, as in Docs                                                 | All docs updated                           |
| 6   | One real run with a route a person uses                               | the wave agent, with the person | —                                                                                 | The summary is in the review file          |
| 7   | Review                                                                | the wave agent                  | —                                                                                 | `/code-review` (high) findings fixed       |

## Required in this wave

- No route added (CLI only) [Proposal]; if one is added, a `ROUTE_RULES` entry with `bmo.run`.
- Nothing is sent without the combined hash; no network in CI.
- Reports are byte-stable for the same answers.
- The public-surface snapshot gains `dp bmo eval`.
- Static export: not affected (reports stay in `.dp/`).

## Tests

- The scorer: a good canned answer scores full; a forged citation, a missing expected fact, a missing unknown and a cut-off reply are each found.
- `--preview` writes every prompt and the combined hash; `--yes-send` with a wrong hash sends nothing.
- Same answers, same report bytes.
- Every case file parses and names only ids that exist in the demo model.

## Docs

- **docs/determinism.md:** the harness section and a row for the score.
- **decisions.md:** edit COD-10 (BMO's checks: evaluation cases and the harness). Current state only.
- **README** (BMO section), **`.claude/CLAUDE.md`** code map (`eval.ts`, `tests/bmo-eval/`), **manual-test-plan** (a real eval run), **docs/release-1.0.0-checklist.md** (the eval run per provider), **docs/CONTRIBUTING.md** (adding a case when a task changes).
- The wave's review file, with the real-run summary and the notes for the release entry.

## Out of scope

- A model grading another model's answers.
- Tuning prompts automatically from scores.
- Comparing providers publicly.

## Start prompt

```
Run Wave 30 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-30-bmo-evaluation.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
