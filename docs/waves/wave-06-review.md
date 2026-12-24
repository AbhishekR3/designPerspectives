# Wave 6 review: findings and acknowledgements

|               |                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**      | 6, findings and acknowledgements (new decision MOD-19; changes to CAN-11, COD-15, HUB-03, PRO-18, REC-01)                               |
| **Release**   | 0.11.0 (with Waves 7, 8, 31)                                                                                                          |
| **Branch**    | `feat/w06-findings`, in its own worktree                                                                                              |
| **Merge**     | PR #75, merge commit `355e277`, December 24, 2026                                                                                      |
| **Size**      | planned M; built as M to L: about 3,600 lines added in `src/` and `ui/src/`, and as many in the tests                                                                                                                   |
| **Real runs** | The wave makes no LLM call of its own. BMO was available and was run on a scratch copy of the demo with the local `gemma3:1b`. See "Real run of BMO" |

## What was built

### One shape for what a check finds

1. **`Finding`** (`src/shared/types.ts`): the rule, what it is about, the severity (error, warning, info), the class, the outcome, a title and a detail for people, the evidence, what the check could not see, and the acknowledgement when there is one. The decision entry is MOD-19.
2. **23 rules in one table** (`FINDING_RULES`, `src/core/findings.ts`): the 19 kinds of warning `dp check` already made, three for broken connections and one for bottleneck candidates. The table names for each rule its severity, its class, its target and its key facts.
3. **The ID is `<rule>:<target>-<facts>`**, two short hashes. It stays the same while the text, a count or a name changes, and a person can read the rule in it.
4. **One entry for every caller** (`computeFindings`, `src/core/findingChecks.ts`): `dp check`, `GET /api/findings`, the home page and the static export.
5. **dp says what it did not check**, with the reason, in the answer, on the page and in `dp check --json`. The page never says that all is well while something was not checked.

### Two kinds computed from the model

1. **Broken connection.** A relationship with a missing end, and a flow step or a diagram over a missing relationship, were errors already and now also show as findings that cannot be acknowledged. New: a stage of a relationship that names an element which is not in the model (info). A missing address is none. This is option a of OQ-MOD-1.
2. **Structural bottleneck candidate** (info, heuristic). A container or software system that at least 4 other containers and software systems have a line to. A component's line counts for its container. People, lines inside one container, and a system next to its own container do not count. Who gets there only through others is counted in the evidence and does not decide. The text says "a suggested risk, not a proven bug" and lists what dp could not see.
3. **Why 4.** Measured on the bundled models: the demo's Mainframe Banking System has 4 and is the only candidate. The next has 3, and all others at most 2.

### Acknowledgements as model data

1. **`dp.acks`** on the element, relationship or view the finding is about, or on the workspace: the finding's ID, the reason (1 to 1,000 characters), who and when. The server sets who and when.
2. **An edit like any other.** It goes through undo, drafts and `dp diff`. Each acknowledgement is a merge unit of its own (`ack:<holder>:<finding>`), so one on main and a change to the same element in a draft never conflict. When both sides acknowledged the same finding, main's stays.
3. **It follows its object.** The first rename of a new element changes its ID and carries its acknowledgements over. A deleted object takes them along. A copy of an element, a flow variant, a linked catalog copy and a project started from a copy have none.
4. **Stale means that dp looked and found nothing.** When a check did not run, or could not see the thing (a closed file, a folder the scan did not reach, a value that cannot be read, a linked copy whose catalog entry is not at hand), nothing is called stale. dp reports a stale one and never removes it.
5. **It cannot hide in the wrong place.** An acknowledgement that stands on another object than its finding silences nothing and is listed as stale.

### Server, command line, home page and export

1. **Routes** (`src/server/routes/findings.ts`): `GET /api/findings`, `POST /api/findings/acknowledge` and `POST /api/findings/clear`, with the permission `edit` (`draft.edit` in a draft). A request names a finding by its ID only. A read-only server and a git version refuse both changes.
2. **`dp check`** prints the same lines as before for what nobody acknowledged, with the same exit codes. An acknowledged warning is not printed, does not fail `--strict`, and is counted in the last line: `OK (2 warnings, 1 acknowledged)`. `--json` has `findings`, `acknowledged`, `stale` and `notChecked` after the older keys.
3. **The home page** has one item, "finding", in place of the old one for warnings, so nothing is counted twice. It opens the Findings page.
4. **The static export** holds the findings, read-only. `--without findings` leaves out the findings and the acknowledgements. The report before an export names who acknowledged what.
5. **`dp diff`** has an Acknowledgements table with the whole reason.

### The app

1. **The Findings page** (`p=findings`): what is open, by how serious it is; what is acknowledged; the acknowledgements with no finding; and what was not checked. Acknowledge asks for a reason, and a text that was not saved is asked about before it is lost.
2. **The Findings overlay** colours each box by its most serious open finding, and says "Warning" or "Warning inside" in words. A lens can start with it.
3. **One number.** The badge on the toolbar button, the line in the bell and the home page count the same thing: warnings nobody acknowledged. Suggestions are not counted.
4. **The change list of a draft** has a group "Acknowledgements" with the reason.

### Fixed on the way

1. **A folder path of this computer no longer goes to BMO.** The challenge task quoted the warnings of `dp check`, and a missing code path named the code folder by its full path. The text now says "the code folder". This was so before the wave.
2. **`dp diff` and the report of `dp export html` print terminal-safe text**, as the other commands do. `--json` and `--out` are exact, as before.
3. **Key code of a whole model reads each file once**, whichever elements name it (`checkKeyCodes`).

### Public surface

`tests/fixtures/surface.json` has four new entries: the property `dp.acks`, because an acknowledgement is model data (Q6.1), and the three findings routes, because the page needs the findings and the two changes. No command, flag or exit code is new. `--without findings` was a name of the export already, which changed nothing until now.

**README:** a new section, "See what needs a look", with a picture of the demo's Findings page (`docs/images/findings.png`). Four other pictures were taken again, because the toolbar and the dock have a Findings button now. Some sentences are shorter, so that the page stays under its limit of 1,500 words. "In your build" says that `dp check` runs the same checks as the app.

## How it was checked

- **CI.** `npm run ci` passed on the finished branch (`c466d6f`), in 460 s: 6,656 unit, API and CLI tests in 292 files and 850 browser tests. The UI build and `make-demo` changed nothing, and the package check passed.
- **Tests.** `tests/TESTS.csv` went from 5,762 rows to 5,920 (1,205 API, 191 CLI, 3,739 unit, 785 browser). A row can stand for many cases.
  - New: `findings-core` (41 rows), `findings-checks` (40), `findings-units` (19), `findings-api` (13), `findings-more` (12), `findings-ui` (6) and `findings-demo` (1) in `tests/unit/`, and `tests/browser/findings.spec.ts` (16 rows, 18 tests).
  - `findings-more` and the browser file were written by an agent that did not build the feature.
  - Changed on purpose: `project-removal.test.ts` (a project started from a copy has no acknowledgements), `cli-check-diff.test.ts` and `api.test.ts` (the demo's last line is `OK (1 acknowledged)` now, and `--json` has new keys), `data-access-checks.test.ts` (the home item `finding` in place of `warnings`) and `dot-paths-list.test.ts` (it scans before it checks).
- **The lines of `dp check`, old against new.** The code of 0.10.0 and this branch were run on the 6 demos of `tests/fixtures/compat/`, 6 small projects, a new demo, a scanned demo (with and without `--strict`) and 6 shops broken on purpose. Same lines and same exit codes, but for one new information line about a bottleneck candidate.
- **Speed** (`tests/unit/scale.test.ts`, on this machine; the budget in brackets):
  - `GET /api/findings` on model M: 24 to 25 ms (250), on model L: 44 to 55 ms (250);
  - 1,110 elements, each with a missing path and an acknowledgement: 106 to 111 ms (330);
  - 5,000 files and 100 components with 12 key code entries each: 574 to 578 ms (1,750).
- **An older dp.** 0.10.0 opens a model with `dp.acks`, edits it and saves it with every acknowledgement as it was.
- **By hand, on a new demo in Chromium:** every step of stop 26 of the demo tour but the one in a draft (`findings.spec.ts` does that), with `dp check` beside it: Clear, the overlay, undo, a warning from a ticked **D**, Acknowledge, `--strict`, the acknowledgement with no finding, Clear. On the command line also `dp diff` and `dp export html` with and without `--without findings`. No file of the export holds a path of this computer.

### The reviews

1. **First code and security review** (after the UI was built). Fixed: an acknowledgement on another object than its finding silenced it; checks that had not looked at a closed, deep or unlisted place called acknowledgements stale; key code had no limit for the route and read a file once per element; two decisions of one name had the same finding; the bottleneck walk had no limit; a reason could hold control characters; `dp diff` cut reasons and hid acknowledgements typed by hand; a project started from a copy kept them.
2. **Second code review** (of those fixes). 9 findings, all fixed. Five were more cases of "stale, although dp had not looked": step data that cannot be read, a linked copy whose catalog entry is not at hand, a scan made with another intake, a file that cannot be read, a decisions folder that cannot be listed. One was a fault of the first fixes: a project where two objects share an ID could not be copied. The others: a line of `dp check` for a stale acknowledgement that was not true in each case, a reason form that stayed when its finding went, and an answer for another version than the one shown.
3. **Accessibility.** Four things fixed: what can be pressed in a finding is at least 24 px high; Reload says what it found; the same announcement twice in a row is read twice; lists stay lists for screen readers that drop them without a marker. All text and marks pass WCAG AA (the lowest is 5.36 to 1).
4. **`/code-review` (high)** on the finished branch. 2 findings, both fixed with a test. A finding about a flow showed its key and had no link, because the page looked among the diagrams only. An acknowledgement could be refused with "that finding is gone" when the look at key code was cut short: the finding's own element is looked at first now, and the text says what happened.
5. **`/security-review`**, made by the `security-auditor` agent on the branch's diff, because the skill reads the main checkout. Nothing of high or medium severity. Of three low ones, two are fixed: a lone carriage return typed into the file could end a table row of `dp diff --out`, and a reason could hold characters that turn the direction of text. The third is Limit 12.

### Real run of BMO

BMO was available. On a scratch copy of the demo with two missing code paths, one of them acknowledged, with the local `gemma3:1b`:

- **challenge** on the containers of the Internet Banking System: the block of dp's own findings named the open warning, without a folder of this computer, and not the acknowledged one. The first run was cut off at the output limit; the second gave an answer whose cites dp marked as bad.
- **draft-summary** of a draft with one acknowledgement: the prompt had the rule, the object and the reason, and no name.
- **explain** the mainframe: the list of what was left out names `dp.acks` and says why.

The model is too small for a judgement of the answers. The prompts were what the run was for.

## Differences from the wave file

1. **Grouped lines are still one line.** `dp check` prints one line for all unused stored files, but each file is a finding of its own. One finding for the group would have silenced every file that becomes unused later. So the home page counts findings, and `dp check` counts lines.
2. **Unmapped code leaves out what the intake closes now.** Before, a file closed after the last scan was still named. This is the one intended change to the lines of `dp check`.
3. **BMO's challenge is not told about acknowledged warnings.** A person has answered them. The text of a draft's changes does tell BMO that a finding was acknowledged and why, never by whom.
4. **No kind for "Since you looked".** The wave file allows it as an option. The count under "Now" does the job.
5. **`GET /api/findings` has a limit for key code**, that of a code search, because the page asks after every edit. Past it the page says that some key code was not checked. `dp check` reads all of it. A request to acknowledge looks at the finding's own element first.
6. **"Start from a copy" drops acknowledgements**, as every other copy does. The wave file does not name this case.
7. **Two decisions of the same name** count with their number, so acknowledging one leaves the other open. The first acknowledgement then has to be made again when a second decision of that name is added.
8. **Step 3 was built in two parts**, and the fixes after the reviews in a second worktree while the tests were written.

## Limits and not verified

1. **A missing address is no finding** (the answer to OQ-MOD-1, see "Questions"). System Testing says it on the line where one is needed.
2. **`code/unmapped` and the bottleneck have no key fact.** One acknowledgement also covers a file or a dependent that comes later.
3. **A container where the intake closes a folder** never gets a stale "unmapped code", because dp cannot say what is in there.
4. **An acknowledgement on main counts in a draft's "behind" number**, as a sticky note does.
5. **When main edits an acknowledgement and a draft deletes its object**, both go without a conflict.
6. **When main renames a new element for the first time and a draft acknowledges a finding on it**, the acknowledgement can be lost. The finding is then open again.
7. **"Used by 6" and the bottleneck's 4** for the mainframe count different things: people and systems at any level there, containers and systems with a line of their own here.
8. **Two stale acknowledgements of one rule on one object** print the same line twice in `dp check`. The page shows their reasons.
9. **An older dp and a lens that starts with the Findings overlay.** 0.10.0 reads `@findings` as a tag group that does not exist and reports a model problem. A team that uses it needs 0.11.0 everywhere.
10. **A reason typed for a finding that goes away meanwhile** goes with it: there is nothing left to acknowledge.
11. **A broken flow step can vanish before anyone sees it.** The next save of the model drops a flow step over a relationship that does not exist, and opening a diagram can be such a save. Its problem then goes from `dp check` and from the page. This was so before the wave (checked on 0.10.0) and is not changed here.
12. **With an `intake.json` that cannot be read, `dp check` still names the source files that no component maps**, also one that a person closed after the last scan: paths only, never content. This was so before. Leaving them out would let `dp check --strict` pass because a file is broken.
13. **Focus and pages.** Opening the page leaves the focus on the toolbar button under it, and closing it with the "Diagram" button drops the focus. Notes and Data access do the same, so this is one fix for all pages.
14. **Not tried:** a screen reader, Safari, Firefox and Windows (which dp does not support). The handoff route of BMO was not run, only the direct one.

## Notes for the release entry

- **Added:** the Findings page, the Findings overlay and the count in the toolbar, the bell and the home page. Acknowledge a finding with a reason, kept in the model as `dp.acks`. Two new kinds: broken connections (a stage that leads to an element which does not exist) and structural bottleneck candidates. `GET /api/findings`, `POST /api/findings/acknowledge`, `POST /api/findings/clear`. `dp check --json` has `findings`, `acknowledged`, `stale` and `notChecked`. `dp export html --without findings`. An Acknowledgements table in `dp diff`.
- **Changed:** an acknowledged warning is not printed by `dp check` and does not fail `--strict`; the last line counts it. Code that the import's intake closes after the scan is not named as unmapped any more.
- **Fixed:** BMO's challenge prompt named the code folder by its full path on this computer.
- **For people who upgrade:** nothing to do. A project has no acknowledgements until someone makes one. An older dp keeps `dp.acks` and does not act on it.

## Questions

No question is open. One was open before the wave and was answered after its merge, on December 24, 2026:

- **OQ-MOD-1: what is a "broken connection" when dp already refuses a missing end?**
  - **a. What is really broken (the recommendation).** The two errors also show as findings and cannot be acknowledged. A stage that names an element which is not in the model is a new finding. A missing address is none.
  - **b. Also a missing address:** each line that lists HTTP endpoints and leads to an element without an address.
  - **Answer: a**, as built. The owner left the choice to the recommendation. The reasons: a broken connection names something that is not there, while an address is an optional field (RUN-07). System Testing already says "No address: set one on ..." where it is needed. Option b would ask every team that does not use System Testing to acknowledge a warning on each such line, and a count that is never zero is soon not read.

## Feedback

_(empty: for the owner)_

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
