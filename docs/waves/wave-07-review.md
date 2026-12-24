# Wave 7 review: model metrics

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 7, model metrics (decision COD-12; changes to PRO-18)                                                 |
| **Release**   | 0.11.0 (with Waves 6, 8, 31)                                                                          |
| **Branch**    | `feat/w07-metrics`, in its own worktree                                                               |
| **Merge**     | PR #78, merge commit `10d21e0`, December 24, 2026                                                                                             |
| **Size**      | planned M; built as M: about 2,600 lines added in `src/` and `ui/src/`, and about 2,000 in the tests                                                                       |
| **Real runs** | The wave makes no LLM call of its own. One line in BMO's prompts changed, so BMO was run twice on scratch copies of the demo. See "Real runs of BMO" |

## What was built

### Coupling numbers from the model

1. **Four figures for every system, container and component** (`src/core/metrics.ts`): Ca (how many depend on it), Ce (how many it depends on), instability (Ce ÷ (Ca + Ce)) and the cycle it is in. A pure function of the model; nothing is stored.
2. **Counted on the diagram where the element is one of the parts:** a system on the landscape, a container on its system's container diagram, a component on its container's component diagram. So a number can be checked by counting boxes. People count in Ca and Ce; no cycle runs through a person.
3. **One rule with the drawing.** Which box stands for an element, and on which diagrams a line can be drawn, is one set of functions in `src/core/diagrams.ts` now (`boxOn`, `inScope`, `diagramsOfLine`). The drawing and the metrics both call them.
4. **A cycle names its diagram and its members**, and which of them stand there for a whole other system or container, inside which the loop may not close.
5. **Beside another version.** In a draft, or when a version is compared, the answer lists the elements whose figures are others there, with the old ones.

### Where the numbers show

1. **The Metrics page** (`p=metrics`): a table per level with search and sorting, the cycles, how each figure is calculated with an example from the model on screen, and what dp does not compute and why. `p=metrics/<figure>` opens one explanation. The page says that BMO gives none of the figures; the list of figures (`src/shared/metricFigures.ts`) can mark one as BMO's.
2. **A "Coupling" section** in the panel of everything but a person.
3. **Four overlays** under "Coupling" in the dock: `@metric:ca`, `@metric:ce`, `@metric:instability`, `@metric:cycle`. One hue from dark to light, and each box says its value in words. A lens can start with one.
4. **`dp metrics [PATH] [--level system|container|component] [--json|--csv]`**.
5. **The static export** has the figures only with `--with metrics`.

### From the code scan

1. **A tab on the page** (`src/import/scanMetrics.ts`, `GET /api/metrics/scan`): files, languages, size and coupling for each container root of the last scan, with its component folders. It works before there is a model.
2. **It says what it does not know:** approximate; which languages' imports were not read; how many imports match several files; how many source files lie in none of the containers; that the scan stopped at a limit; that the scan is out of date. What could not be counted shows "—", never 0.
3. **A folder closed after the scan does not show**, and an intake that cannot be read gives a sentence and no figures (COD-03).

### On the way

1. **Opening a diagram of a large model is fast.** Opening one diagram asked every diagram which lines it draws. It now asks per line. For the large test model (5,000 elements, 20,000 lines) that step took 669 ms and takes 37 ms. Wave 28a had left this for this wave.
2. **BMO's prompts name what they do not carry.** Decision COD-11 asks for it: every text prompt now says "coupling figures … not carried yet", until Wave 11 puts them in. No figure is sent.

### Decisions and planned features

COD-12 says what is built, and PRO-18 has `--with metrics`; both changes are in `docs/decisions-history.md`. `docs/planned_features.md`: A28 (figures from a report of another tool) names the page, and A41 (recent changes and files with no import line in the scan tab) is new. The files of Waves 8, 9, 19, 21 and 28 say what they get from this wave. The manual test plan has the rows MT-DRAFT-537 to MT-DRAFT-550.

### Public surface

`tests/fixtures/surface.json` has four additions: the command `dp metrics` with its three options, its exit codes (0 printed, 1 the model cannot be measured or the options do not fit together, 2 no model), and the routes `GET /api/metrics` and `GET /api/metrics/scan`, both with the permission `open`, like the findings and the import status. The page, the panel and the overlays need the first route, the tab the second. No `dp.*` key is new.

**README:** a new section, "See which parts lean on each other", with a picture of the Metrics page (`docs/images/metrics.png`). Four other pictures were taken again (`overview`, `draft`, `flow` and `ask`), because the toolbar has a Metrics button and the dock a Coupling tab now. Some sentences are shorter, so that the page stays under its limit of 1,500 words.

## How it was checked

- **CI.** `npm run ci` passed on the finished branch (`31145de`), in 511 s: 6,797 unit, API and CLI tests in 298 files and 863 browser tests. The UI build and `make-demo` changed nothing, and the package check passed.
  - Two runs before it failed on a time budget: the notices of a hub with 20 projects took 2,928 and 2,759 ms (2,700). Alone, that takes 685 to 707 ms on `main` and 711 to 722 ms on this branch; in the full run it competes with every other test file. The test now takes the fastest of up to three runs, each with a hub of its own, as the code search budgets do. The budget is the same.
  - In the first of them a test of `redact-gaps.test.ts` was over its limit too (534 ms, 500), while other heavy work ran on the machine. It passed in both later runs.
- **Tests.** `tests/TESTS.csv` went from 5,920 rows to 6,037 (1,214 API, 202 CLI, 3,825 unit, 796 browser). A row can stand for many cases.
  - New in `tests/unit/`: `metrics` (against the drawing, and by hand), `metrics-api`, `metrics-scan`, `metrics-ui`, `metric-figures` and `cli-metrics`. New in the browser: `metrics.spec.ts` (13 tests). Most were written by an agent that did not build the feature.
  - Changed on purpose: `bmo-pack.test.ts`, `bmo-turns.test.ts` (its window is 16,500 tokens in place of 16,384) and `bmo.spec.ts`, because each BMO prompt has one more line. `export-report.test.ts` and `characteristics-cost.test.ts` have new cases.
- **Numbers against the drawing** (`metrics.test.ts`): on the demo and the older-version fixtures, each Ca and Ce is the number of boxes that the diagram draws a line from or to.
- **The rule for which lines a diagram draws, old against new.** The code before and after was run on 22 stored models and 4,000 random ones, and by the reviewer on 3,000 other random ones. The answers were the same. The step took 83 ms on model M and takes 8; on model L 669 and 37.
- **Speed** (`tests/unit/scale.test.ts`, on this machine, the budget in brackets): `GET /api/metrics` on model L (5,000 elements, 20,000 lines) takes 62 to 69 ms (250), and a component diagram there 42 to 46 ms (250).
- **By hand, on a new demo in Chromium:** the cycle of four on the page, in the overlay and in the panel; a draft without the line from Push Notification Service to Mobile App (the cycle has three systems then, "was cycle of 4"); the demo's own draft ("6, was 5"); the scan tab before a scan; `dp metrics` as text and CSV, and in a folder with no model (exit 2); an export with and without `--with metrics`. No error in the browser's console.

### The reviews

1. **Security audit** of the server side (the `security-auditor` agent). One medium finding, the time grew with the square of the scan's size, and four low ones, among them deep recursion, counts from closed folders and unclean text in the CSV. All fixed but a part of one: the number of imports that match several files stays as the scan counted it, also when a folder was closed since. The page says then that the scan is out of date.
2. **Code review** of the server side (the `code-reviewer` agent). Seven findings. Fixed: a line between two people was counted in "From N modelled lines"; a file that could not be read gave 0 in place of "—"; another cycle of the same size did not show as changed. One is Limit 7.
3. **Accessibility** (the `accessibility-tester` agent). Fixed: the focus was lost after "Show all" and after a member was pressed in the panel; "Ca", "Ce" and "—" have words for a screen reader; wide tables scroll by keyboard; the overlay buttons say which one is on; the dock's counts and empty chips had too little contrast (2.1 to 3.8 to 1), in every overlay.
4. **`/code-review` (high)** on the finished branch. Four findings, all fixed with a test:
   - a Focus or Hide filter on a figure dimmed every box once its overlay was off and another version was shown;
   - the page stayed on "Computing…" when it was opened while a version failed to open;
   - the scan tab said "no source files" for a container whose code lies outside the scan's containers;
   - the scan tab did not say that the scan had stopped at its limit of files or of folder depth.
5. **Security review** of the finished branch, by the `security-auditor` agent, because the skill reads the main checkout. Nothing high or medium, three low. Fixed: a scan file with thousands of very deep paths could block dp (1,000 paths: 15 s and 480 MB; now half a second, a sentence and no figures). The other two are Limits 10 and 11.

### Real runs of BMO

BMO was available. Both runs were on scratch copies of the demo.

- **Handoff** (`scripts/bmo-handoff-gate.ts`), answered by a fresh agent that read only the prompt. The question was which systems depend on the mainframe and what its coupling and instability numbers are. 10 of 10 statements were cited. For the numbers it said that they were not in the material, and it did not make any up.
- **Direct**, with the local `gemma3:1b`: explain the Session Cache. The path works from preview to answer. The model's 3 claims had bad cites, and dp held them back. It is too small for a judgement of the answers.

## Differences from the wave file

1. **No cycle runs through a person** (the owner's answer below). The wave file had people as nodes everywhere. In the demo, people in cycles would have joined 7 of the 10 systems into one loop through the customer.
2. **The tab "From the code scan" shows containers with their folders** (the owner's answer below). Unmapped code stays on the Findings page. Recent change counts and files with no import line are planned feature A41.
3. **The static export has a switch**, `--with metrics` (the owner's answer below). [Wave 21](wave-21-static-export.md) had planned the page in every export.
4. **BMO's prompts changed by one line**, against the plan's "no change", because COD-11 asks that a prompt names what it leaves out. The example in `demo/bmo-example/` has a new hash because of it.
5. **"Lines" is a column of its own:** how many relationships an element's figures come from.

## Limits and not verified

1. **The date of the scan is that of its file on this computer.** The scan writes no date, so that the same code gives the same file. After a `git clone` it is the clone's date.
2. **An import from a file in no listed folder is recorded nowhere**, so a container's coupling from the scan can be too low. On the demo's sample code no folder is listed, so every coupling figure is "—" there.
3. **A file over the scan's size limit** counts with the size the scan recorded, which is at most 1,000,000 bytes.
4. **One loop can show more than once:** on the landscape and on the container diagrams of the systems in it. Wave 8's rule on cycles has to expect that.
5. **"Used by" and the bottleneck finding** count other things than Ca. The page says how.
6. **An older dp and a lens that starts with a metric overlay.** 0.10.0 reads `@metric:…` as a tag group that does not exist and reports a model problem. A team that uses it needs 0.11.0 everywhere.
7. **An element that a draft removes** is not on the page of the draft. The change list names it.
8. **Hiding is ready, not used.** The core leaves out hidden elements without a trace in the other numbers, and has tests for it. Nothing is hidden before Wave 19. Who may see the scan's folder names is a question for that wave.
9. **Focus and pages:** as on the other pages, opening leaves the focus on the toolbar button, and closing with "Diagram" drops it.
10. **An import between two open folders stays counted until the next scan**, also when the one file it came from is closed now. No name shows, and the page says that the scan is out of date.
11. **A crafted `intake.json` can make dp slow.** Hundreds of long patterns against one path with thousands of folders take long to match (`src/import/globs.ts`). This was so before, on the Import code page and in `dp check`; the scan tab uses the same filter. Not measured.
12. **The toolbar is fuller.** In a narrow window with the panel open, the path of the diagram beside the buttons is cut a little sooner.
13. **Not tried:** a screen reader, Safari, Firefox, the browser's own zoom, and Windows (which dp does not support).

## Notes for the release entry

- **Added:** the Metrics page: how many parts depend on each system, container and component and on how many it depends (Ca, Ce), instability and dependency cycles, from the lines in the model, with the formula and an example for each. A Coupling section in the element panel, four Coupling overlays, `dp metrics`, `GET /api/metrics`. A tab with files, languages, size and coupling from the code scan (`GET /api/metrics/scan`). `dp export html --with metrics`.
- **Changed:** BMO's prompts say that coupling figures are not in them. The counts and empty values in the overlay dock are easier to read.
- **Fixed:** opening a diagram of a very large model no longer computes every other diagram.
- **For people who upgrade:** nothing to do. An older dp reports a lens that starts with a Coupling overlay as a model problem.

## Questions

No question is open. Three were asked before the build, on December 24, 2026. The owner's answers as given:

- **Can a dependency cycle run through a person?** Answer: "Software only (Recommended)". People count in Ca, Ce and instability, and a cycle holds systems, containers and components only.
- **Are the metrics in the static export?** Answer: "If the user wants metrics they can include it else deafult is to leave it out". So `--with metrics` adds them.
- **What does the tab "From the code scan" show?** Answer: "Containers and folders (Recommended)".

## Feedback

_(empty: for the owner)_

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file. The questions were asked about code metrics, before the owner chose model coupling; the "Applied" lines say what changed._

### ★Q7.1 Which metrics are computed, approximate or imported?

**Analysis** [Fact]

- **No metric is computed today.**
- **The raw material exists:**
  - the file import graph (`codeMap.ts:235-249`);
  - the folder graph (`scan.ts:966-975`);
  - line counts (`codeMap.ts:251-256`);
  - rough function ranges (`codeMap.ts:484-523`).
- **What the book says** (notes `fundamentals…md:50-55`, `:102`):
  - instability I = Ce ÷ (Ca + Ce);
  - abstractness A, and distance D = |A + I − 1|;
  - LCOM measures structural cohesion, not logical cohesion;
  - complexity: the industry norm is below 10; the authors prefer below 5.

**Per metric**

- **Ca, Ce, I and cycles: computed** from imports. They are exact for what the import graph sees, with a coverage note such as "JS/TS: relative imports only".
- **A and D:** computed where a language has abstract types (Java, and TypeScript interfaces and abstract classes). Approximate for Python ABCs and Protocols.
- **Complexity: approximate.** Decision points per function, counted from tokens the way common tools count them [Training]. Tested on fixtures with known values.
- **LCOM4: approximate.** It counts groups of methods linked by the fields they share, read from tokens. Java fields used without `this.` are a known miss.
  - The alternative is importing it from a Java metrics report where a team has one.
  - Few tools report LCOM for Python or TypeScript [Training].

**Recommended.** Compute Ca, Ce, I, cycles, A and D. Compute complexity and LCOM4 as approximate, with labels. Import from reports later, if teams have them.

**Owner's thinking:** Go with what you think is best.

**Applied.** Changed by Q5.1 and Q5.2. Ca, Ce, instability and cycles are **computed from the model's own lines**, per level, so they work for any language. LCOM, complexity, abstractness and distance need a parser, so they are not built; importing a report from a tool that already measures them is a planned feature. A brownfield view gives similar figures from the scan.

### Q7.2 Where metrics show

**Recommended.**

- A "Code metrics" section in the panel.
- An overlay.
- `dp metrics --json|--csv`.

A chart of abstractness against instability (the "main sequence") comes later.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended, renamed 'Coupling': a panel section, an overlay, `dp metrics --json|--csv` and the Metrics page.

### Q7.3 Speed on large repositories

**Recommended**

- Heavy work runs in the CLI or a worker thread, with a cache. It never runs inside a web request.
- A test on a generated repository of 20,000 files.

**Owner's thinking:** Go with what you think is best.

**Applied.** No worker thread, cache or 20,000-file test: the work is linear in the model, which is small. A test with a generated model of 5,000 elements and 20,000 lines under a written time budget replaces them.

### Q7.4 Thresholds

**Recommended.** Thresholds are sidecar settings:

- complexity warns at 10;
- D warns at 0.7 [Proposal];
- cycles are always reported.

**Owner's thinking:** Go with what you think is best.

**Applied.** Thresholds move to Wave 8's rules as rule parameters, so the limits live in one place. The complexity and distance thresholds are gone with those metrics.
