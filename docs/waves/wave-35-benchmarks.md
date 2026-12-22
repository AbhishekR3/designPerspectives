# Wave 35: Benchmarks

|                 |                                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**      | Planned. The owner settled what is measured (2026-12-22): performance, security, deployability, and fit for professional architecture work across the software development life cycle. How it is run is still open (OQ-PRO-2) |
| **Branch**      | `feat/w35-benchmarks`, from `main` after the import waves (5, 15, and better 22 and 20) are merged                                                                                                                                               |
| **Size**        | M                                                                                                                                                                                                                                                |
| **Release**     | 0.15.0, with Waves 32b and 28b, before 28b. The numbers go into the README and the release notes in the 1.0.0 release change                                                                                                                     |
| **Depends on**  | Hard: Wave 30 (`dp bmo eval`, the scorer, the report files), Wave 28a (scale tests), Waves 5 and 15 (a scan measured before them would measure the old scan). Better first: Waves 22 and 20. Open source repos are read only; none is copied into this repo |
| **Owner items** | A way to state results: accuracy of the reverse-engineering, time saved, citation quality, speed on large models                                                                                                                                  |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Before building: discuss with the owner (required)

**The four groups of measures below are settled; the rest is a first sketch.** The owner chose the groups (OQ-PRO-1, answered 2026-12-22). The measures inside each group, the repo set and the results table are proposals. A session that starts this wave must **not** build from this file as written. It first settles what is still open with the owner, using `AskUserQuestion`, and records the answers here (in "Questions, options and answers") and in `docs/decisions.md` where a decision is settled, before any code. What is open, with a recommendation for each point, is OQ-PRO-2 in [../open_questions.md](../open_questions.md).

Topics to cover, one or two questions at a time, with a recommendation and its trade-off for each (topic 2 is answered; topics 3 to 8 are OQ-PRO-2):

1. **What the numbers are for.** A resume, the README, finding real defects in the scan, or all three? The answer changes how strict the ground truth must be.
2. **Which measures are relevant.** Answered: the four groups in "What is measured" below. Left to confirm at the start of the wave: the measures inside each group, and which of them is the headline.
3. **How ground truth is made.** Who draws the reference models, from what (the project's own docs, or the owner's reading), how many, and whether a second person checks a sample. How to state the limits honestly.
4. **Which repos.** Size, language and style mix; whether the owner can discuss them in an interview; licence and stability (pin a commit).
5. **The matching rule.** Whether name match or code-path match is fair, how to treat renamed or merged components, and which C4 levels count.
6. **BMO in the benchmark.** Which provider and model, the cost limit, whether a run without an LLM (scan only) is the main number, and how to keep runs repeatable when a model changes.
7. **What to publish.** Where the results appear, how they are worded, and what the report must say about N and method so no number is overstated.
8. **What would count as failure.** What result would change the product (for example, recall below a threshold at C2), so the benchmark leads to work and not only to a table.

Do not fill in the "Results to fill in" table with any number that a run did not produce.

## What is measured

The owner's answer (2026-12-22): "Benchmarks are performance, security, deployability, and relevant metrics to a tool like this for professional development of system architecture during SDLC". The groups are settled; the measures in them are proposals [Proposal].

| Group | The question it answers | Measures |
| --- | --- | --- |
| **Performance** | Does dp stay quick on a large system? | B5, with the memory of a scan and the response times of the API (median, 95th percentile) |
| **Security** | Does dp keep secrets in and strangers out? | S1 to S4 |
| **Deployability** | How easily does a team install, run and upgrade it? | P1 to P5 |
| **Fit for the life cycle** | Does it help at each stage of professional architecture work? | Understand an existing system: B1, B2, B3. Design and ask: B4, B6, B7. Build: L1. Review and maintain: L2 |

### Security, deployability and the life cycle [Proposal]

None of these needs an LLM. S1 to S4 and P1 to P5 need no reference model either.

| # | What it measures | How it is measured | Class | Reuses |
| --- | --- | --- | --- | --- |
| S1 | Secrets kept in: the share of planted secrets that are masked, and harmless values masked by mistake | A generated set of files (settings, CI files, JSON, code) with known planted values, read through BMO's file gate; harmless values counted on pinned repositories | computed | `src/assistant/redact.ts`, `tests/unit/redact-gaps.test.ts` |
| S2 | Access: the share of changing routes that refuse a person without the permission | Every route in `ROUTE_RULES` called by a person with no permission | computed | `src/server/auth.ts`, `tests/unit/permissions.test.ts` |
| S3 | Hostile input: attacks that get through (a file outside the code folder, a hostile repository, a cross-site request, text that writes to the terminal) | A fixed list of attacks run against a real server and the CLI; the number is attacks tried and attacks that worked | computed | the security tests in `tests/unit/` |
| S4 | Supply chain and network: runtime dependencies, known vulnerabilities by severity, and outbound calls in a session without an LLM | The lock file and the package manager's audit, with its date; a full demo session with outgoing connections recorded (expected: none) | computed (the audit changes with its date) | `package-lock.json`, `scripts/check-package.ts` |
| P1 | Install: time and commands from nothing to the first diagram; package size | A clean folder on a named machine, median of several runs | computed (times vary by machine) | `npm run ci` (its install step) |
| P2 | Where it runs: the systems and Node versions on which a clean install, the unit tests and the demo pass | One row for each system and Node version tried; one not tried is named | computed | `.gitlab-ci.yml` |
| P3 | Start: time until the server answers, for one project and for a hub of 10 and 50; memory at rest | `dp serve` timed on the demo and on generated hubs | computed (times vary by machine) | `src/server/hub.ts` |
| P4 | Upgrade: projects of every released version that open and save unchanged | The compatibility fixtures | computed | `tests/fixtures/compat/` |
| P5 | In a pipeline: time of `dp check` and `dp diff` on a large model, from a fresh checkout | The sample CI jobs on generated models | computed (times vary by machine) | `demo/ci-examples/`, `tests/unit/largeModel.ts` |
| L1 | Build: the share of a coding plan's items whose state (done, not done, check by hand) is right | A known draft and a commit that builds a known part of it; `dp plan --check` compared with what was built | computed | `src/core/codingPlan.ts` |
| L2 | Review and maintain: the share of known changes that dp reports, and false alarms | Known changes to a pinned repository (a folder moved, a component's code deleted, new code no component covers, a pinned function renamed), then `dp check` and `dp diff` | computed | `src/core/cliReports.ts`, `src/core/keyCode.ts` |

How these could mislead: **S1** measures the forms somebody thought of, so the set needs forms the rules were not written for; **S2** and **S3** show that known attacks fail, not that there are no others; **P1** and **P3** depend on the machine and the network; **L2** depends on which changes are chosen, so the list is fixed before the run.

### Import, BMO and speed [Proposal]

The first list of benchmark families. Not every family needs to be built.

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

The six items below cover the life-cycle and performance groups. The security and deployability groups (S1 to S4, P1 to P5) and L1 and L2 are added here once their measures are confirmed.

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
| Planted secrets masked, of [N]           | [X]%        |
| Harmless values masked by mistake, of [N] files | [N]  |
| Changing routes that refuse a person without the permission | [X] of [Y] |
| Attacks that worked, of [N] tried        | [N]         |
| Runtime dependencies; known vulnerabilities (date) | [N]; [N] |
| From nothing to the first diagram        | [T] s       |
| Systems and Node versions that pass      | [list]      |
| Projects of older versions that open unchanged | [X] of [Y] |
| Coding plan items with the right state   | [X]%        |
| Known changes reported; false alarms     | [X]%; [N]   |

## Questions, options and answers

Open: OQ-PRO-2 (topics 3 to 8 above, each with a recommendation). Topic 1 (what the numbers are for) follows from the answer below for the README and the release notes; confirm it at the start of the wave.

- **OQ-PRO-1, the owner's answer (2026-12-22), word for word:** "Benchmarks are performance, security, deployability, and relevant metrics to a tool like this for professional development of system architecture during SDLC". Read as: four groups of measures of dp itself, the fourth being how well dp serves architecture work across the software development life cycle.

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
