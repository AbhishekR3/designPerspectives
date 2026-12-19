# Wave 35: Benchmarks

|                 |                                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**      | Planned; starts with a discussion with the owner, not a build (OQ-PRO-1). Measures how well the code scan and BMO's import match a model a person drew by hand, and how fast dp is on large models. Gives the project numbers it can state    |
| **Branch**      | `feat/w35-benchmarks`, from `main` after the import waves (5, 15, and better 22 and 20) are merged                                                                                                                                               |
| **Size**        | M                                                                                                                                                                                                                                                |
| **Release**     | 0.15.0, with Waves 32b and 28b, before 28b. The numbers go into the README and the release notes in the 1.0.0 release change                                                                                                                     |
| **Depends on**  | Hard: Wave 30 (`dp bmo eval`, the scorer, the report files), Wave 28a (scale tests), Waves 5 and 15 (a scan measured before them would measure the old scan). Better first: Waves 22 and 20. Open source repos are read only; none is copied into this repo |
| **Owner items** | A way to state results: accuracy of the reverse-engineering, time saved, citation quality, speed on large models                                                                                                                                  |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Before building: discuss with the owner (required)

**This brief is a first sketch, not a settled plan.** The goal, the measures, the repo set and the results table below were drafted early, to reserve the wave and to give the owner numbers to put on a resume later. They have not been thought through with the owner. A session that starts this wave must **not** build from this file as written. It first holds a discussion with the owner, using `AskUserQuestion`, and records the answers here (in "Questions, options and answers") and in `docs/decisions.md` where a decision is settled, before any code. The discussion is open question OQ-PRO-1 in [../open_questions.md](../open_questions.md).

Topics to cover, one or two questions at a time, with a recommendation and its trade-off for each:

1. **What the numbers are for.** A resume, the README, finding real defects in the scan, or all three? The answer changes how strict the ground truth must be.
2. **Which measures are relevant.** Is element precision and recall the right headline, or should the headline be time saved, review effort, or usefulness of the result to a person new to the system? Which measures would mislead (for example, a high recall on trivial repos)? "Benchmarks to consider" below is the starting list.
3. **How ground truth is made.** Who draws the reference models, from what (the project's own docs, or the owner's reading), how many, and whether a second person checks a sample. How to state the limits honestly.
4. **Which repos.** Size, language and style mix; whether the owner can discuss them in an interview; licence and stability (pin a commit).
5. **The matching rule.** Whether name match or code-path match is fair, how to treat renamed or merged components, and which C4 levels count.
6. **BMO in the benchmark.** Which provider and model, the cost limit, whether a run without an LLM (scan only) is the main number, and how to keep runs repeatable when a model changes.
7. **What to publish.** Where the results appear, how they are worded, and what the report must say about N and method so no number is overstated.
8. **What would count as failure.** What result would change the product (for example, recall below a threshold at C2), so the benchmark leads to work and not only to a table.

Do not fill in the "Results to fill in" table with any number that a run did not produce.

## Benchmarks to consider [Proposal]

A basic layout of the benchmark families, for topic 2 of the discussion. Not every family needs to be built; the discussion picks the ones that serve the purpose from topic 1.

| #   | Family                                | What it measures                                                                                                             | How it is measured                                                                                     | Class                                  | LLM?     | Person?             | Reuses                                                                                |
| --- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------- | -------- | ------------------- | ------------------------------------------------------------------------------------- |
| B1  | Import accuracy, scan only            | Element and relationship precision, recall and F1 per level (C1, C2, C3) against a hand-drawn reference model                | `dp scan` on a pinned commit, the candidates compared with `truth.json` by the fixed matching rule     | computed                               | no       | draws the reference | `dp scan`, `src/import/scan.ts`, `src/import/analysis.ts`                             |
| B2  | Import accuracy with BMO              | The same measures after BMO's import file is applied, per provider, model and prompt version                                 | The import tasks run on the scan, the file checked and turned into a draft, the draft compared as in B1 | proposed (scored by a computed rule)   | yes      | draws the reference | `src/assistant/importTasks.ts`, `dp import --check`, Wave 30's send confirmations     |
| B3  | Review effort, time to a usable model | Items a person has to decide; the mix of verified, partly verified and unverified; reviewer minutes against drawing by hand   | Counts from the analysis and the review levels; minutes entered by hand with the date and the person    | computed (counts), by hand (minutes)   | optional | yes (minutes)       | `src/import/review.ts`, `src/import/analysis.ts`                                      |
| B4  | BMO answer quality on real repos      | Valid-citation rate, expected facts found, forbidden refs, complete replies                                                  | Wave 30's cases written for each benchmark repo, scored by the existing scorer                         | computed scoring of proposed answers   | yes      | writes the cases    | `src/assistant/evalScore.ts`, `src/assistant/eval.ts`                                 |
| B5  | Speed and scale                       | Scan time against file count; open, diagram, layout, export, `dp check` and `dp find` times at 100, 500 and 1,000 containers | Generated models and code trees, timed on a named machine; the median of several runs                  | computed (times vary by machine)       | no       | no                  | `tests/unit/largeModel.ts`, `tests/unit/scale.test.ts`, `tests/browser/scale.spec.ts` |
| B6  | Repeatability                         | The scan's output is the same bytes on every run; how much BMO's answers vary over N runs of the same prompt hash            | Byte compare for the scan; B2 and B4 measures over N runs, the spread reported                         | computed (scan), measured spread (BMO) | for BMO  | no                  | the byte-stable rule, the preview hash                                                |
| B7  | Cost                                  | Tokens and money per import and per answer, per provider and model                                                           | Read from the run records of B2 and B4; prices with the date they were read                            | computed from run records              | yes      | no                  | `.dp/bmo/runs/` written by `src/assistant/providerBackend.ts`                         |

How each number could mislead, to be answered in the discussion:

- **B1, B2:** a high recall on small or textbook repos; a name match that rewards copying folder names. State N, the repo sizes and the matching rule next to every number.
- **B3:** reviewer minutes from one person on repos they already know. State who reviewed and whether they knew the repo.
- **B4:** cases written by the same person who tuned the prompts. Keep a held-out share of cases.
- **B5:** times from one fast machine. Name the machine; compare runs only on the same one.
- **B6:** a small N hides a large spread. State N.
- **B7:** prices change. Date every price.

## Goal (first sketch, to be settled in the discussion)

1. **A ground-truth set.** For N open source repositories of different size and language, a hand-made C4 model (containers, components, relationships) kept as a reference in `demo/benchmarks/<repo>/truth.json`. Each entry records the repo URL, the commit and who drew it.
2. **`dp bench scan`.** Runs the scan (and, when an LLM is connected, the import) on each repo and compares the result with the reference. Reports precision, recall and F1 for elements and for relationships, per level (C1, C2, C3), and the review level mix (verified, partly verified, unverified).
3. **Time to a usable model.** Records the scan time, the number of items a person has to decide, and the minutes a reviewer needed (entered by hand, with the date and the person).
4. **BMO quality on real repos.** Reuses Wave 30's scorer: valid-citation rate, expected facts found, forbidden refs, complete replies, per prompt version and per provider.
5. **Scale.** Reuses Wave 28a's generated models: open, layout and export times at 100, 500 and 1,000 containers.
6. **A report file.** `.dp/bench/<date>.json` and a Markdown table, byte-stable for the same input, with the exact commands that made it.

## Rules

- No network in `dp bench scan` unless the person passes the same confirmations as `dp bmo eval --yes-send`. A canned mode (`--canned`) makes no call.
- The reference models are labelled as hand-drawn and as one person's reading. The report says so; it states no number without the N it came from.
- Matching rule (first sketch; topic 5 settles it, and the report states it): an element matches when its name matches after normalisation, or when it maps to the same code path. Relationships match on the pair and direction.
- A new route, flag or exit code updates the public-surface snapshot (`npm run surface:update`) and this wave's review file says why.

## Determinism

B1, B3 (counts) and B5 are **computed**: the same repo and commit give the same numbers (B5's times vary by machine and are stated with it). B2 scores **proposed** output (BMO's import file) by a computed rule. B4 is a computed score of proposed answers. B6 measures how far proposed output varies. The wave adds its rows to [`docs/determinism.md`](../determinism.md).

## Checks

- Unit tests for the matcher and the scorer on a tiny fixture (known precision and recall).
- `dp bench scan --canned` passes in CI.
- The report is identical on two runs of the same input.

## Results to fill in (for the README and the resume)

| Measure                                  | Result      |
| ---------------------------------------- | ----------- |
| Repos in the set (N), languages, size    | [N]         |
| Element precision / recall at C2         | [X]% / [Y]% |
| Relationship precision / recall at C2    | [X]% / [Y]% |
| Median scan time, repo of [K] files      | [T] s       |
| Share of items verified without a person | [X]%        |
| Reviewer minutes vs hand-drawn minutes   | [A] vs [B]  |
| Valid-citation rate (BMO, [M] cases)     | [X]%        |
| Open time at 1,000 containers            | [T] s       |

## Questions, options and answers

Open: OQ-PRO-1 (the eight discussion topics above). Answers: none yet; the discussion at the start of the wave writes them here.

- Which repos? A mix of small (about 5 services), medium and one large; pick ones whose architecture is documented, so the reference can be checked against the project's own diagrams.
- Who draws the references? A second person agreeing on a sample of them would make the numbers stronger.

## Stop and ask if

- The discussion with the owner is not recorded in "Questions, options and answers" yet.
- A measure would need an open source repo, or part of one, copied into this repository.
- A run would send data to an LLM without the same confirmations as `dp bmo eval --yes-send`.
- A result is below the failure line agreed in topic 8: report it, do not tune the benchmark to pass.

## Out of scope

- Comparisons with other tools, in the repository or in the results.
- Any number a run did not produce, and any number stated without its N, method and date.
- Changes to the scan or BMO to improve a number: those become their own work items, as topic 8 says.

## Start prompt

```
Run Wave 35 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-35-benchmarks.md. Do not build yet: first hold the discussion in
"Before building: discuss with the owner" with me, using AskUserQuestion, one or two
topics at a time, and record the answers in the wave file and in docs/decisions.md. Then
follow the files: branch from main as the header says, brief each subagent with files and
line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
