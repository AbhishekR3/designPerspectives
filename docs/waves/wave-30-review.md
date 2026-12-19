# Wave 30 review: BMO evaluation and harness

|                   |                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------- |
| **Wave**          | 30, BMO evaluation and harness                                                                |
| **Release**       | 0.8.0 (with Waves 1, 2, 25)                                                                   |
| **Branch**        | `feat/w30-bmo-evaluation`, from `main` at `60b78fd`                                           |
| **Merge**         | PR #23, merge commit `c7e49ed`, 2026-12-18                                                    |
| **Size**          | planned M; built M–L (127 files, about 8,100 lines added; 100 of the files are cases and canned answers) |
| **Real runs**     | 2026-12-18: the handoff route (answered by a fresh Claude Code agent) and local Ollama `gemma3:1b` (see "The real runs") |

## What was built

**Cases (COD-10).** `demo/bmo-eval/cases/<task>/<id>.json`: 17 cases over the eight BMO tasks, at least two per task, on the demo model and its sample code. A case holds its selectors (task, element, relationship, diagram, lens, refs, text, draft), the expected cited facts, the expected unknowns (a few terms each), and forbidden refs (traps that are really absent: not sent, not in the model, not a file, not among the draft's changes). Refs use one grammar: `model:` `note:` `file:` `decision:` `fact:`. Wave 1's real-run gate is two of them: `explain/payments-service` (forbids decision 0009 and `sample_code/payments/fraud-client.ts`) and `import-level/c2`. `demo/bmo-eval/answers/<task>/<id>/<kind>.txt` holds canned answers written from each case's real prompt: `good` and the bad kinds that apply (`forged-cite`, `missing-fact`, `missing-unknown`, `truncated`; `cut-off` is a backend that throws the provider's cut-off error), 100 answers in all. `demo/bmo-eval/README.md` says how to read, run and refresh a case. The cases ship with the demo (owner's answer), so an installed dp has them; `make-demo` does not touch the folder.

**The runner (`src/assistant/eval.ts`, new).** Loads and checks the cases (`parseCase`, `loadCases`), makes a temporary copy of the bundled demo with one scan (`makeFixture`), builds each case's direct prompt with a fixed budget (100,000 tokens) and checks it (`buildCases`: every id exists, expected facts are in the pack, forbidden refs are not), combines every case's confirm hash into one (`combinedHash`), runs each answer through the task's own `validate` and the citation check (`runEval`, calling `runTask`, never `runBmo`: no draft or decision is written), and writes the preview and the report. The person's own model is never read.

**The scorer (`src/assistant/evalScore.ts`, new; pure).** Per case: the reply (complete, not-json, cut-off, no-answer, error, not-run), valid or not, items shown and held back, cites accepted / forged / misquoted / malformed / unrelated, expected facts cited or missed, expected unknowns listed or missed (approximate), forbidden refs touched, and `full`. Text answers are scored from the checked cites (`citeKeys`, `citeFailure`, new in `citations.ts`); import answers are applied in memory (`Project.dryEdit`, new) and each item scored with the import review's own subject and checks (`subjectIn`, `typedTextsAt`, new exports of `src/import/review.ts`); decisions by their `affects`. Expected unknowns match by whole term, case ignored (`mentionsTerm`, sharing the citation matcher's pattern builder). No weighted score. `cannedVerdict` checks that each canned answer fails only on its own dimension. Reports: `reportJson` (stable key order, no time, path, usage or version: same answers, same bytes) and `reportMarkdown` (a row per answer, totals by task and by model, what was missed).

**The command.** `dp bmo eval [path] [--task T] [--case C] [--preview | --yes-send HASH | --canned] [--label TEXT] [--json]` in `src/cli.ts`. `--canned` needs no settings and no network. `--preview` writes every prompt (`prompt.md`, `handoff.json`, `schema.json` per case) and `eval.json` under `<path>/.dp/bmo/eval/preview/`, prints sizes, cost estimate, destination and the combined hash, and sends nothing. `--yes-send HASH` refuses unless the hash is the combined hash of the same cases and destination; it then sends each prompt (direct; logged in `.dp/bmo/runs/` with `eval: <hash>`) or reads each case's `result.json` (handoff). Reports go to `.dp/bmo/eval/<UTC time>Z.json` (0600). A send stops at once when BMO is off and after two backend failures in a row. Exit codes `BMO_EVAL_EXIT` (0 done, 1 refused, a case errored or not run, a canned verdict that does not hold); a low score never changes the exit code.

**Smaller changes.** `BmoError` carries `cutOff` (`backend.ts`), kept through the provider retry wrapper (`providerBackend.ts`, `cutOffError`); `RunLogEntry.eval`; folder-taking handoff functions (`writeHandoffAt`, `handoffBackendAt`, …) in `handoffBackend.ts`; `Project.dryEdit` (the body of `edit` without writing; `edit` calls it).

**Surface.** `dp bmo eval` and its flags, and the exit codes `bmo eval` (`BMO_EVAL_EXIT`), were added to `tests/fixtures/surface.json` with `npm run surface:update`, because the wave adds a command (the Working rules ask the review file to say why). No route, permission or `dp.*` key was added.

**Docs.** `docs/determinism.md`: the BMO harness section (each guide and each sensor, its file, what it catches, its gaps) and a row for the score. COD-10 states the current decision (`docs/decisions-history.md` has the row). `README.md` (BMO), `.claude/CLAUDE.md` (map, commands, tests), `demo/README.md` (tour stop 15), `docs/CONTRIBUTING.md` (refresh a task's cases; the security model: nothing sent without the combined hash), `docs/release-1.0.0-checklist.md` (an eval run per backend), `docs/manual-test-plan.md` (MT-DRAFT-309 to 311), `docs/waves/README.md` (later waves add cases in `demo/bmo-eval/`), `docs/open_questions.md` (OQ-COD-1).

## How it was checked

- `npm test`: 89 files, 1835 tests pass (vitest through `npm test` only). New: `tests/unit/bmo-eval-scorer.test.ts` (53 tests: the matcher, cite keys and failures, each bad answer found on its own dimension, import evidence and the review's subjects, decision affects, handoff no-answer, the stop rule, run-log outcomes, a provider cut-off through `directBackend`, byte-stable reports, the combined hash across fixtures and orders, no absolute path in a prompt, nothing written by a run), `tests/unit/bmo-eval.test.ts` (9 tests over the shipped cases), and 14 CLI tests in `tests/unit/cli-bmo.test.ts` (preview, refusals, a wrong hash sends nothing, the right hash logs each run, the handoff round trip, filters, a kept result, a run that stops early exits 1, a quoted path, and nothing written or deleted through a link). The tests were written by agents that did not write the code.
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run surface:check`, `npm run test:list` (1803 tests listed), and the full `npm run ci` after the last commit.
- `npm run dp -- bmo eval --canned`: exit 0, "Every canned answer scored as its kind says (100 answers, 17 cases)".
- `/code-review` (high): six findings and three nits, all fixed in `933121f` (a provider cut-off lost its mark through the retry wrapper; an unreadable answer stopped the run; a run stopped by `off` exited 0; file evidence with made-up lines counted as accepted; import items were not scored as the review scores them; a filtered preview deleted other cases' answers; run-log outcomes; an unquoted send command) except the nit "no review file yet", which this file answers. The first real run then showed that a scan fact about something else was counted as forged, where the review counts it as no support; fixed in `6be1df5` (`unrelated`).
- `/security-review`: one finding, confirmed by a proof of concept and a separate false-positive check (confidence 8 of 10, medium): `writePreview` deleted folders recursively without checking for links, so a repository that commits `.dp/bmo/eval/preview` as a link to a folder outside it would have its target's folders deleted by `dp bmo eval --preview` (the defaults reach that path with no setup). Fixed in `cdc2fbb`, in the style of `src/core/projectRemoval.ts`: `evalFolder` checks every folder from `.dp` to a case folder (lstat, then the real path) and refuses a link before anything is written or sent, for the preview, the send and the report; a re-preview removes only folders that hold a `handoff.json` dp wrote, and only the handoff's own file names, never recursively. Four tests cover a linked preview folder, a linked `.dp`, a linked `.dp/bmo/eval` and linked or foreign folders inside the preview.
- No UI changed, so `static/` was not rebuilt; no browser test was added.

## The real runs

`dp bmo status` before the runs: BMO on, backend handoff, no LLM connected. Both runs used scratch folders outside the repository; the cases ran on a temporary copy of the demo.

**Handoff (owner's choice "this session").** `dp bmo eval --preview` wrote 17 prompts (about 74,000 tokens in all, combined hash `d23301709bd9…`). A fresh Claude Code agent on the same model as this session (Opus) wrote each `result.json` from that folder's `prompt.md` and `schema.json` only, with no access to the cases; then `dp bmo eval --yes-send d23301709bd9… --label claude-code/opus-blind-agent` scored them:

| Total | Rows | Full | Complete | Facts | Unknowns | Cites ok | Forged | Held back |
| ----- | ---- | ---- | -------- | ----- | -------- | -------- | ------ | --------- |
| all   | 17   | 7    | 17       | 50/53 | 10/17    | 182      | 0      | 0/102     |

By task, full: ask 1/2, challenge 0/2, decision-from-draft 2/2, describe-to-model 2/2, draft-summary 1/2, explain 0/3, import-level 1/2, suggest-labels 0/2. Every expected fact of the text tasks was cited; no cite was forged; nothing was held back. What was missed: seven expected unknowns (the answers named other real gaps, for example "what sensitive data the Payments Service handles was left out on purpose", not the one each case expects); one expected C3 relationship (the C3 prompt holds almost no evidence: no scan facts, no imports); and in suggest-labels, the expected file evidence and 8 misquoted cites each (the prompt gives only bare code paths).

**Local Ollama `gemma3:1b`** (`dp bmo set --backend direct --provider ollama --model gemma3:1b` in the scratch folder; sends to 127.0.0.1:11434 only). `--preview` (combined hash `57f19ac3da80…`), then `--yes-send 57f19ac3da80… --label ollama/gemma3:1b`:

| Total | Rows | Full | Complete | Facts | Unknowns | Cites ok | Forged | Held back |
| ----- | ---- | ---- | -------- | ----- | -------- | -------- | ------ | --------- |
| all   | 17   | 0    | 14       | 7/53  | 0/17     | 10       | 173    | 233/249   |

The command exited 1, as it should: `describe-to-model/refund-service` timed out ("Ollama gave no answer in 180 seconds"), and the run went on past it (one failure does not stop a send). Both `draft-summary` answers stopped at the output limit and were scored `cut-off`. The other answers came back as JSON but mostly cited things that were not sent (173 forged cites; 233 of 249 statements or items held back); the import and suggest-labels answers broke the task's rules (wrong object types, missing relationship ids), and both decisions put names, not ids, in `affects`. 63,344 input and 12,607 output tokens; a second send of the same prompts gave the same token counts (temperature 0 and seed 1). [Proposal] A 1B model is not usable for BMO; the run shows that the eval tells a weak model from a strong one on every task.

The first send, before the review fixes, stopped after a timeout on the eighth case and exited 0; it is what showed findings 2 and 3 for real.

## Differences from the wave file

- **"Stop and ask" fired in part** and was answered by the owner (2026-12-18): the answer's "not shown" part is `unknowns`, free text, not ids. Answer: keep Wave 1's answer shape; an expected unknown is a few ids, names or paths matched as whole terms in an `unknowns` entry (or an import file's `questions`), labelled approximate.
- **Cases live in `demo/bmo-eval/`**, not `tests/bmo-eval/` (owner's answer), because `tests/` is not in the package and the command ships.
- **The real run is two runs** (owner's answer "Both"). The handoff answers were written by a fresh agent that saw only the prompts, not by the main session, because the main session wrote the cases' expected facts and traps and its answers would not be a fair measurement.
- **Eval builds the direct prompt variant**, also for a handoff backend: the handoff variant's import text lets the agent read "the repository" (which would be the person's, not the demo copy). The handoff wording is therefore not measured by the eval; the Wave 1 gate script still covers it.
- **Prompts use a fixed budget** (100,000 tokens), not the person's setting, so packs are the same on every machine and canned answers match them.
- **Added:** `Project.dryEdit` and the in-memory import scoring (a review finding); the `unrelated` evidence count; `--label` and `--json`; `--canned` writes no report.
- **Import scoring** goes beyond the wave file's "ids and citations": an item's level comes from the import review's own checks, because that is what decides whether a person sees it as verified.

## Limits and not verified

- Expected unknowns are the case writer's guess at one gap each; a real answer that names other true gaps scores "missed" (seen in the handoff run). [Proposal] Draw expected unknowns from the pack manifest's left-out list, which dp computes.
- Three pairs of cases build byte-identical prompts (`draft-summary/*`, `decision-from-draft/*`, `suggest-labels/*`): the lens selector does not reach those prompts, and suggest-labels has no selectors. The pairs differ only in what they expect.
- `import-level/c3-payments-service` carries almost no evidence (no scan facts, no measured imports), and suggest-labels gives only bare code paths, so a careful answer has little it can cite.
- **A product bug found by the eval, outside this wave:** a `suggest-labels` draft changes nothing, because the importer keeps a non-empty field that no earlier import wrote ("Uses" stays). Confirmed with the real importer. OQ-COD-1, answered after the merge: suggested labels replace the old ones when a person approves them (COD-02; Wave 2, part 2b).
- The eval does not ask whether a cite supports the whole statement (as in Wave 1); a model grading answers is out of scope.
- The Claude API and the OpenAI API were not run (no key on this machine); U1 and U3 stay open for them. Ollama was run with a 1B model only.
- Not run: the eval in a hub or with sign-in on (it is a CLI command over its own temporary copy, so neither applies); `--yes-send` against a provider that returns HTTP errors for real (tested with a stand-in).
- The run log is outside this wave and unchanged: `logRun` (`providerBackend.ts`) makes `.dp/bmo/runs` with a recursive `mkdir` and writes `<n>.json` into it, so a linked `.dp/bmo/runs` would receive the run records of `dp bmo run` and of an eval send. It deletes only its own `<n>.json` files. [Proposal] Give `logRun` the same link guard in a later change.
- Manual test plan rows MT-DRAFT-309 to 311 cover a canned run, a handoff run and a provider run.

## Notes for the release entry

- Added: `dp bmo eval`: fixed evaluation cases for every BMO task, shipped in `demo/bmo-eval/`, scored on cites, expected facts, expected unknowns, forbidden references and complete replies, never on wording. `--canned` scores the shipped answers with no network; `--preview` writes every prompt and one combined hash; `--yes-send HASH` sends exactly those to the configured backend (or reads a handoff's results) and writes a report to `.dp/bmo/eval/`.
- Added: the BMO harness section in `docs/determinism.md`: what steers BMO before it answers and what checks it after, with the gaps.
- Changed: the BMO run log records a cut-off answer apart from other failures, and an evaluation send carries its combined hash.

## Questions

- OQ-COD-1: may BMO's suggested labels replace the labels a relationship already has? Answered by the owner after the merge (2026-12-18): yes, when a person approves them. Recorded in COD-02; built in [Wave 2](wave-02-notes-context-help.md), part 2b (item 11).

## Feedback

## Questions, options and answers

None open. Settled: evaluation cases with a runner (fake backend in CI, a real model on request), and the harness as a section of `docs/determinism.md`.

Answered during the wave (2026-12-18, by the owner):

- **Expected unknowns.** Options: match terms (keep the answer shape; whole-term match in `unknowns`, approximate); add a `notShown` field (ids only; all text templates to new versions, the gate answers re-recorded); count only (whether any unknown is listed). Answer: match terms.
- **Where the cases live.** Options: `demo/bmo-eval/` (ships with the demo model they are written against); `tests/bmo-eval/` (as the wave file said; an installed dp has no cases). Answer: `demo/bmo-eval/`.
- **The real run.** Options: handoff through this session; local Ollama; both; the Claude API with the owner's key. Answer: both.
- **OQ-COD-1** (found by the eval). Options: leave it open and merge; build "replace only generic labels" in this wave; build "replace every proposed label" in this wave; stop before merging. Answer: leave it open and merge.
