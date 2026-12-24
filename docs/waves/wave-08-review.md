# Wave 8 review: rules and presets

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 8, rules and presets (decision MOD-20, new; MOD-16 built; changes to MOD-17, MOD-19, REC-05, REC-06 and COD-12) |
| **Release**   | 0.11.0 (with Waves 6, 7, 31)                                                                          |
| **Branches**  | `feat/w08a-rules` (part a) and `feat/w08b-detectors` (part b), each in its own worktree              |
| **Merge**     | 8a: PR #80, merge commit `101ca36`, December 24, 2026. 8b: PR #81, merge commit `b834852`, December 24, 2026 |
| **Size**      | planned L; built as L: about 7,200 lines added in `src/` and `ui/src/`, and about 7,800 in the tests  |
| **Real runs** | The wave makes no LLM call of its own. What BMO's challenge task is told changed, so BMO was run twice on scratch copies of the demo. See "Real runs of BMO" |

## What was built

### One table of rules (8a)

1. **`src/shared/rules.ts` is the one table of everything dp checks:** 59 rules, each with a title, a category, how serious it is, its class (computed, approximate or heuristic), what it means, why it matters and its limits. The page, `dp check`, the server and the export read the same table.
2. **The 16 checks of the checklist moved into it with the same IDs.** Their results were pinned by a test before the move. One changed on purpose: "Uses 2" counts as no label now.
3. **A project chooses what runs.** `rules` in `designperspectives.json` holds the presets that are on and, per rule, off or on, how serious, and the limits. It is written only when it differs from the default. What a newer dp wrote is kept. Drafts, undo, `dp diff` and the merge know each preset and each rule by itself.
4. **No rule stops a save.** A rule that a team makes a "Problem" fails `dp check` and cannot be acknowledged. A guess stays a suggestion, whatever the file says.

### C4 basics, on by default (8a)

1. **Empty fields are warnings (MOD-16):** no description, no technology on a container or component, a line that says nothing ("", "Uses", "Uses 2"), a line between containers with no technology. "TBD" counts as filled in. Also: a flow that shows a box and something inside that box.
2. **Adding an object needs only its structure.** That was so already; tests say so now for each kind of object.
3. **Empty fields are listed, and not in the number** on the Findings button, the bell and the home page (the owner's answer below).

### Five presets a team can switch on (8b)

All of them read the model only, never code and never what runs.

| Preset          | Finds                                                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure       | Loops of dependencies; lines that go up instead of down the layers (by a tag group the team chooses); a box that 10 depend on, that depends on 10, or 5 of each; a web or mobile front end with a line to a database. Hints: names such as "Order Manager", containers with no decision |
| Data            | Data in a store that 2 or more containers write; a database that 2 or more write to or do not say; who can read sensitive data (a list to go through)                                                                                                                              |
| Microservices   | The shared database again; 5 or more lines between two containers; 4 calls in a row in a flow that wait for each other; 20 or more services in one system                                                                                                                           |
| Event-driven    | Events that can go round in a loop; a topic that something writes and nothing reads                                                                                                                                                                                             |
| Security basics | What people and systems outside have a line to (a list to go through); sensitive data over a technology that does not encrypt, or on something tagged "Unencrypted"                                                                                                                |

1. **Each says what it could not judge:** a box with no symbol, a line with no data letters or no kind, a line that stops at a whole system, no tag group chosen. The page has it under **Not checked**, and `dp check` prints it for the rules of these presets.
2. **A loop is one finding,** at the most detailed level where it closes: components, else containers, else systems. The level is part of its ID, so an acknowledgement of one loop never covers another.
3. **Numbers are starting values** that a team can change. They count from themselves on.

### Where it shows

1. **The Rules page** (`p=rules`, from the Findings page): presets, dp's own checks by area, and the checklist's checks, each with its switch, how serious, its limits, its findings and its reference note. Text only for a person without `edit`, on a read-only server and for a git version. It is not in a static export.
2. **`dp check --preset NAME`** also runs a preset, this once. **`--fail-on warn|error`** says when to fail (`--strict` is the same as `warn`). A note says which rules a project switched off or made less serious.
3. **`dp checklist [PATH] [--json]`** lists the checklist with the state and answer of each item. It changes nothing.
4. **The reference library.** A note has an address (`p=reference/<slug>`). Eight of the 15 starter notes name the rules they explain, and a rule links to its note.
5. **BMO's challenge** is told what the rules of the chosen presets found on the diagram it looks at.
6. **The demo** has the preset Structure on. Its one loop is acknowledged with a reason, and stop 26 of the tour draws a line from a web page to the database to see a rule at work. The help card explains front end and back end.

### On the way

1. **The focus goes into a page over the diagram and back out,** on every such page (it stayed on the toolbar button before).
2. **Back leaves a note's form** on the Reference notes page.
3. **The home page looks again** when an item of an import draft is reviewed.
4. **A flow step whose number is stored as a number** no longer stops the flows from being read.
5. **One project of a hub cannot take the home page away from the others:** a check that fails gives an error card for its project.
6. **The export report** lists findings about security and sensitive data, so nobody sends them out without seeing it.
7. **The CI example for GitHub** passes the name of the base branch through the environment and not into the command.

### Decisions and planned features

MOD-20 is new: the table, the presets, the settings, and what was left out. MOD-16 is built. MOD-17, MOD-19, REC-05, REC-06 and COD-12 say what changed. All of it is in `docs/decisions-history.md`. `docs/determinism.md` has a row for each group of rules. [Wave 19](wave-19-lenses-for-roles.md) has a note on the **Not checked** sentences, and [Wave 31](wave-31-design-review.md) links to this file. The manual test plan has the rows MT-DRAFT-551 to MT-DRAFT-579.

### Public surface

`tests/fixtures/surface.json` changed on purpose:

- the route `PATCH /api/rules-settings`, with the permission `edit` (`draft.edit` in a draft): which checks run is part of the model;
- the command `dp checklist` with `--json` and its exit codes (0 printed, 2 no model);
- `dp check --preset` and `--fail-on`, with the six names of the presets.

No `dp.*` key is new. The block `rules` in `designperspectives.json` is an addition to the file format: an older dp keeps it as an unknown field, and files of older versions open and save byte for byte as before (`tests/fixtures/compat/` is untouched).

**README:** "See what needs a look" says that the team chooses the checks, with a new picture: a warning about a line from a web page straight to a database. The pictures of the overview, a draft and BMO's answer were taken again.

## How it was checked

- **CI, part a.** Every step passed on `344607a`: 7,017 unit, API and CLI tests, 898 browser tests, the demo, the package.
- **CI, part b.** Every step passed: 7,395 unit, API and CLI tests, 908 browser tests, the demo, the package. The first full run, on `a5f24d9`, had two failures that were real: two older tests expected the demo as it was before this wave (one acknowledgement, and prompts one line shorter). Both follow the demo now. The quick checks and all unit tests then passed on `8df842b`, which differs only in those two test files.
- **Time budgets.** The three test files with time budgets ran alone in both parts. Two full runs of part a had failed on a budget while other programs used the machine: two tests of `scale.test.ts`, then one of `redact-gaps.test.ts`. Measured alone, the two of `scale.test.ts` take 730 and 131 ms (723 and 113 on `main`).
- **Tests.** `tests/TESTS.csv` went from 6,037 rows to 6,471. Most tests were written by agents that did not build the feature.
  - Every rule has a model where it finds something, one where it must not, and one where it has to say what it could not check.
  - The loops are also compared with a second calculation, written in the test, on 600 models at random from a seed. A scratch run of 20,000 other models agreed.
  - The results of the 16 checklist checks were pinned before their code moved (`checklist-rules-baseline.test.ts`).
- **Speed, on this machine.** The findings of the large generated model (5,000 elements, 20,000 lines) take about 190 ms when every field is empty, and about 230 ms with every preset on. The budget of each is 420 ms.
- **By hand.** In the built app, on copies of the demo: a line from the Single-Page Application to the Database, the finding, the link to its rule, two presets on, undo, an acknowledgement, a draft with a preset and a limit of its own (main did not change), a read-only server, a narrow window, a static export opened from disk, `dp check` with each `--fail-on`, and `dp checklist`. No error in the browser's console.

### The reviews

1. **Before the build:** the `architect-reviewer` agent read the design.
2. **Part a:** a code review found two bugs, a home page card that stayed old after an import review and a note's form that Back left open. Both are fixed. The security review found nothing.
3. **Part b, code review of the detectors** (the `code-reviewer` agent). Ten findings, four of them wrong results. All of them are fixed: an answer drawn as a line of its own counted as one more waiting call; a database was silent about a whole system that writes when one of its containers only reads; a stored procedure counted as a second writer; a topic named at a part of a queue was "read by nobody". One nit is Limit 3.
4. **Part b, security review** (the `security-auditor` agent). Nothing high. Two medium: a project with a very long technology or very many pieces of data could use up the memory or block the server of a hub. Both are fixed. Five low ones: fixed, except that the **Not checked** sentences are not filtered for hidden objects. Nothing is hidden before [Wave 19](wave-19-lenses-for-roles.md), and that wave's file says what to do.
5. **The testers of part b** found that an acknowledgement of one loop could cover another, that loops between systems with containers were not found, that lines out of a database counted as writes, and that "HTTP over TLS" was called unencrypted. All fixed.
6. **Part b, accessibility check** (the `accessibility-tester` agent) of the Rules page, on the built app. One problem, fixed: the page had two regions named "Structure" and two named "Data", so somebody who moves by regions could not tell them apart.
7. **Part b, last round, on the changes since the first reviews.**
   - _Code review:_ three wrong results, fixed: a topic was "read by nobody" when its reader is a copy from the shared catalog; the same for a topic at a part of a shared queue; "HTTP/HTTPS" was taken for encrypted. Of the nits, two stay as they are (Limits 13 and 14).
   - _Security review:_ nothing high. Two medium: a container with many lines and many components, or a technology of several megabytes, could still hold up a hub. Fixed. The worst model described takes about 0.6 s now (a technology of 4.8 MB), and the others less than 0.1 s. The low ones are fixed too. One of them was older than this wave: a project whose `drafts` is a file and not a folder took the home page of the whole hub away.
   - _The testers:_ with no data letters in the whole model, the rules about topics said nothing. They say now what they could not check. In the export report's new list, a title could show a value that another list of the same report hides. Fixed.

### Real runs of BMO

BMO was available. Both runs were on scratch copies of the demo with every preset on and a line from the Single-Page Application to the Database.

- **Handoff** (`scripts/bmo-handoff-gate.ts`), answered by a fresh agent that read only the prompt: a challenge of the container diagram. 10 of 10 statements were cited, none held back. The run showed a fault: the prompt said "dp found no problems by rule", because the lines of the new rules did not count as being about the diagram. Fixed with a test: the prompt names the front end that goes straight to a database now.
- **Direct**, with the local `gemma3:1b`, the same task after the fix. The path works from preview to answer. The model repeated one sentence 60 times, and dp held all of them back. It is too small for a judgement of the answers.
- **`dp bmo eval --canned`:** every canned answer scored as its kind says (180 answers, 32 cases).

## Differences from the wave file

1. **`PATCH /api/rules-settings`, not `PUT`.** Only what is sent changes, so two people who switch different rules do not overwrite each other.
2. **Rule IDs stay as they were.** The checklist's IDs have no group in front (`descriptions`), because they are in people's files.
3. **There is no `referenceSlug` for each rule.** A note names its rules, and a rule names the starter note that explains it, where there is one.
4. **`dp checklist` exits 2 where there is no model.** The wave file said that it never fails. The state of the items never fails it.
5. **The long chain of waiting calls is approximate, not computed:** whether a call waits is often read from the name of a technology.
6. **"Too many services" counts containers with the symbol Service** in one system, not every container.
7. **More candidates: none taken.** A label that ends in a preposition is good C4 style ("Sends e-mail using"). Acronyms, deployment words and technologies that cannot share a process would mostly find things that are fine. Lines between containers that scale differently wait for the ratings of Wave 9. MOD-20 has the list.
8. **The add dialogs did not change.** None of them refused an empty field, so tests were enough.
9. **The Rules page is not in the static export.** The findings are, as [Wave 21](wave-21-static-export.md) plans.

## Limits and not verified

1. **The limits are starting values,** not measured ones: 10 dependents, 5 lines, 4 calls, 20 services. No team has worked with them yet.
2. **A rule is as good as the model.** Several rules need symbols, data letters or kinds on the lines. Where they are missing, dp says so and does not guess.
3. **The acknowledgement of a pair with many lines** hangs on the first of these lines. A new line that comes before it in the model opens the finding again.
4. **The way round of a long loop** is one of the shortest. The other boxes are listed, not every way.
5. **Several loops joined with each other** are one finding.
6. **"HTTP" on a line inside one machine** is found like any other. The list of technologies can be changed, and the finding can be acknowledged.
7. **What dp does not know:** traffic, copies of a service, retries, how a service is set up, and everything that is not in the model.
8. **A changed limit is not named by `dp check`.** It says what a project switched off or made less serious. The change shows in `dp diff` and in the draft.
9. **A `rules` block nested thousands of levels deep** gives an error when somebody edits the settings. This was so for any block of the file before.
10. **Undo says nothing** on the Findings page when it brings back a rule: the list changes without a message.
11. **`dp roles list` and `dp users list`** print names as they are, also with control characters. `dp check` and `dp checklist` do not. This was so before.
12. **One doubt is told by one rule only.** When two parts of a queue list a topic of the same name and a reader's line stops at the queue, "Every topic has a reader" says that it cannot tell. The rule about loops says nothing.
13. **"Not checked" also stands beside a rule that found nothing and could not see everything.** The reason under it says what is missing.
14. **A limit that was refused** is out of sight when its preset is folded. The app still asks before it is lost.
15. **Not tried:** a screen reader, Safari, Firefox, and Windows (which dp does not support).

## Notes for the release entry

- **Added:** rules and presets. A Rules page to switch checks on and off, to set how serious they are and their limits. The preset C4 basics, on by default: warnings for empty descriptions, technologies and labels, and for flows that mix levels. Five presets to switch on: Structure, Data, Microservices, Event-driven, Security basics. `dp check --preset` and `--fail-on`. `dp checklist`. `PATCH /api/rules-settings`. An address for each reference note.
- **Changed:** "Uses 2", "Uses 3" and so on count as no label, also for the checklist. Opening a page over the diagram moves the keyboard focus into it. BMO's challenge is told what the rules found on the diagram.
- **Fixed:** a flow whose step numbers are stored as numbers is read. A note's form no longer stays open after Back. The home page looks again after an import item is reviewed.
- **For people who upgrade:**
  - **`dp check --strict` can fail on a model that passed before,** because empty fields are warnings now. Fill them in, write "TBD", acknowledge them, switch the rule or the preset off, or use `--fail-on error`.
  - `dp check` prints more notes: which rules a project switched off or made less serious, and what the rules of a chosen preset could not check.

## Questions

No question is open. Three were asked before the build, on December 24, 2026. The owner's answers as given:

- **Do empty fields count in the number on the Findings button?** Answer: "Warnings, not in the number (Recommended)". They are warnings in `dp check` and on the page, so `--strict` fails on them after an upgrade.
- **Does a line between two components of the same container need a technology?** Answer: "Leave them out (Recommended)".
- **Is "Uses 2" a label?** Answer: "Count it as no label (Recommended)", also for the checklist item.

## Feedback

_(empty: for the owner)_

