# Wave 13 review: Contracts and consumer notices

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 13, Contracts and consumer notices; MOD-21 is new, changes to MOD-13, MOD-19, MOD-20, PRO-18, CAN-11, DRF-01, SEC-02, SEC-04, HUB-03, HUB-06 and RUN-01 |
| **Release**   | 0.13.0 (with Waves 14b, 22, 20)                                                                       |
| **Branch**    | `feat/w13-contracts`, in a worktree of its own                                                        |
| **Merge**     | PR #107, merge commit `3cb5d5a0`, December 27, 2026 |
| **Size**      | planned M to L; built as L: 6,809 lines added in `src/`, `ui/src/` and `scripts/`, 6,367 in `tests/`                                                                  |
| **Real runs** | BMO was available: one hand-off answered by a fresh agent, and `gemma3:1b` on a local Ollama ("How it was checked") |

## What was built

A line of the model can name the file that says what a service sends or takes. When that file changes, dp says so to each part of the design that uses it, until somebody marks it as checked or acknowledges it. The decision is MOD-21 in [decisions.md](../decisions.md); it covers the owner's request 19: "When output of service A changes, it should notify service B since service B takes the output of service A as the input. It should notify the user and notify in the UI about this."

### The model

`src/core/contractData.ts`, `modelEdits.ts`, `modelUnits.ts`, `merge.ts`, `rebase.ts`, `keepBoth.ts`, `diff.ts`, `codingPlan.ts`.

1. **`dp.contract`** on a relationship: at most 12 entries of `{kind, file?, pointer?, direction?}`. The kinds are `openapi`, `jsonschema` and `sample`. An entry of a kind that this version does not know is kept and reported.
2. **`dp.contract.seen`** on the line of the one who uses a contract: one mark for each operation, schema or sample, at most 60. A mark holds a fingerprint, the names and types of the fields (never a value), who checked it and the day. Only the server writes it.
3. **A mark is a merge unit of its own**, so marking on main does not conflict with a draft that edits the same line. Copies of an element, a project started from a copy and a static export have no marks.

### The engine

`src/core/contractReader.ts` (which files may be read), `contractShape.ts` (OpenAPI, JSON Schema and samples), `contractCanon.ts` (the form that is hashed), `contractFields.ts` (fields and what breaks), `impact.ts` (who uses what), `contracts.ts` (what each user is told, and marking), `topics.ts` (topics and who reads them, moved out of `rules/runtime.ts`) and new parts of `endpoints.ts`.

1. **The fingerprint** is the same whatever the white space, the order of keys, the documentation words and the names of path parameters. References inside the file are followed, those to another file are not, and dp says so.
2. **Breaking or not known.** Four changes are breaking, by direction: a field that is gone, another type (changed after the merge, see "Questions"), a field that must be sent now, an operation that is gone. Everything else reads "changed, impact unknown".
3. **Who uses it** is found through endpoints and data letters, also through a topic. The way a line points counts in two places only ("Differences", 11). What the model does not say is counted ("dp cannot tell whether 2 more relationships use it"), not guessed.
4. **A file that moved** is compared with what was checked under its old name.
5. **A run has an end:** 5,000 uses, and 2 seconds for a page or 60 for the commands, once for reading and once for comparing. The section, Findings, "Consumers to tell" and the commands say what was not reached. The bell and the home page do not say it, and work it out again the next time.

### Where people see it

1. **Five rules** in `src/shared/rules.ts`, on until a project switches one off: `contract/breaking`, `contract/changed`, `contract/unreadable`, `contract/unchecked` and `contract/live-shape`. The Findings page, the home page, `dp check` and the bell use the same checks, with the same settings and acknowledgements. The bell tells of the first two rules only, and `contract/live-shape` is only in Findings.
2. **The section Contract** of a relationship (`ui/src/panels/ContractSection.tsx`): the contracts, who uses each, what changed, who checked it, and **Mark as checked**. The lenses Engineer, Architect, DevOps and Security show it, Business does not.
3. **Badges** on the user's line ("Contract changed") and on its box ("Contract"), where the lens shows the section, and not in System Testing mode.
4. **The home page and the bell** (`core/homeSummary.ts`, `core/contractNews.ts`, a source in `NOTICE_SOURCES`). With sign-in on, the bell tells the owner of the part that uses the contract, or everybody who may open the project where it has none.
5. **Consumers to tell** (`core/consumersOfChange.ts`): the change list, the apply dialog, the dialog **Update from main…** and `dp diff` name who uses what a change touches. This needs no contract: a changed endpoint, changed example data and changed data letters are told of too, so every project can have this new part.
6. **`dp contracts`** for CI, in both files of `demo/ci-examples/`.
7. **Live calls:** while System Testing runs, dp compares the names and types at the top level of the last call on a line with the line's example data. When neither the request nor the answer fits, Findings has a suggestion: on main, for a person at this computer who has the permission `testing` and no "Cannot see" list.
8. **BMO's prompts** have a line for the contracts of a relationship, and never who checked them. The list of what the lens shows has the word "contracts" now, also in a project without any. **The static export** shows which file a line names; `--without contracts` leaves that out.

### The demo and the docs

The demo's Payments Service has an OpenAPI file and a JSON Schema for its message, both checked, and the sample draft plans an edit that breaks the message's reader. Stop 35 of the tour walks it. The user guide has a part [Contracts](../user-guide.md#contracts); `docs/determinism.md` has five rows, the security model in `docs/CONTRIBUTING.md` four points, and the manual test plan the rows MT-DRAFT-719 to 734. "Read YAML contracts" is A44 in [planned_features.md](../planned_features.md).

### Public surface

- **Two routes.** `GET /api/contracts` (`open`) gives the contracts of the version shown, for the section and the badges. `POST /api/contracts/checked` (`edit`, or `draft.edit` in a draft; 409 when the contract changed since the person looked) marks what a person looked at.
- **One command,** `dp contracts [PATH] [--json] [--fail-on breaking|any] [--code-root FOLDER]`, exit 0, 1 (with `--fail-on` only) and 2 (no model, or one that cannot be read), so that CI can stop on a break.
- **Two `dp.*` keys,** `dp.contract` and `dp.contract.seen`, for the two things the model has to remember.
- **Wider answers, all additive:** `consumersToTell` and `consumersCut` in the compare answer, the previews of an apply and an update, and `dp diff --format json`; `marks` in a change set, and the type `mark` of a change, which History and the commit message name too; `contracts` on each relationship of the state, and the field `contract` of a change to a relationship; the notice kind `contract` with the target `finding`; the section `contracts` in lenses. `--without contracts` of `dp export html` existed and did nothing until now.
- **`dp check` can fail where it did not:** a `dp.contract` or a mark that dp cannot read is a problem of the model (exit 1), and three of the new rules are warnings, so `--strict` and `--fail-on warn` fail on them. Both need a contract in the model. `dp diff` can have the part "Consumers to tell" below "No architecture changes." when only a contract file differs; `--exit-code` does not count it.
- No new permission. Five rule IDs are new, and they are in people's files from now on.

**README:** a new part "Hear when something you rely on changes" with a picture of the demo's broken message, `docs/images/contract.png`. Sentences and captions around it are shorter, so that the page stays within its limit of 1,500 words. The pictures of screens that changed are new.

## How it was checked

- **CI.** Every step passed on `cb20ea0e`: 10,625 runs of unit, API and CLI tests, 652 of tests with a time budget (alone, one after another), 1,191 of browser tests, the type check, lint, format, the public surface, the list of tests, the built page, the demo and the package. After it came only documents and one comment in `src/core/cliReports.ts`; for these the type check, lint, format and the tests that read the documents ran again. (One line of `tests/TESTS.csv` can be several runs.)
- **Tests.** `tests/TESTS.csv` went from 9,114 tests to 9,475. New: 16 unit test files (`tests/unit/contract*.test.ts`, `impact.test.ts`, `consumers-to-tell.test.ts`, `cli-contracts.test.ts`, `demo-contracts.test.ts`, `endpoint-templates.test.ts` and `export-contracts.test.ts`) and `tests/browser/contracts.spec.ts`. Which file covers what is in [tests/README.md](../../tests/README.md). Agents that had not written the code wrote part of them.
  - Older projects open and save as before, byte for byte (`tests/unit/compat.test.ts`).
  - For the fixes of the second code review, 14 of the old faults were put back one by one: 12 were caught, and the two that were not have a test now.
  - Older tests changed only where the wave changed what they state: the requests on a focus of the window (`tests/browser/model-sync.spec.ts`, one more), the sections of the lenses, the list of rules, the number of the demo's files, and four hashes of BMO's prompts (`tests/unit/bmo-review-other-tasks.test.ts`). For the hashes the old and the new prompts were compared: the word "contracts" is the only difference.
- **Speed,** measured on a shared machine, medians of several runs beside `main`:
  - A model without contracts takes the same time as before for the findings, the state, the bell and the home page. Comparing two versions takes about 5 to 10% longer (150 to 155 ms before, 158 to 168 ms now, in the largest model measured).
  - With 100 contracts of 200 operations each on one service, the first look takes about 0.5 seconds and each later one about 0.1. With 20 files that lines share it is 0.16 and 0.05.
  - Files made to do harm: seven kinds, each under 1 MB, had crashed dp, held it for 11 to 27 seconds, or made it answer with an error. Each is refused or read in under 0.4 seconds now, comparing versions with one of them takes at most 1.5 seconds, and four new tests hold most of this.
- **By hand,** on scratch copies of the demo:
  - stop 35 of the tour, step by step in the running app;
  - a call through System Testing that did not look like the example data: the finding came, with names and types only;
  - `dp contracts` with each `--fail-on`, on a file as it was, a changed one and a deleted one; `dp check`, `dp diff` and `dp export html`, with and without `--without contracts`;
  - the picture for the README. With the page as it was, a click on a badge left the head of the section under the bar "Details". That is fixed and has a test.

### BMO

- **`dp bmo eval --canned`:** all 234 answers in 47 cases scored as their kind says.
- **Hand-off,** answered by a fresh agent that saw only the prompt: an explanation of the line that carries the demo's OpenAPI contract, with 11 cited statements, all held. The contract is in the prompt, and neither who checked it nor when.
- **Local, with Ollama and `gemma3:1b`:** the prompt was sent and answered. The one citation of the answer did not hold, so dp showed no statement. This model is too small for more than a check that the way works.

### The reviews

1. **Before the build:** the `architect-reviewer` agent read the plan against the settled decisions and the code. The owner approved the plan with its points worked in.
2. **First code review** (`code-reviewer`): 16 findings. All are fixed but one, a type that only allows more ("Questions", below). The worst: with two contract files on one relationship, a mark of a removed file made the other file read as breaking.
3. **First security review** (`security-auditor`): no high finding. Two medium ones, both fixed: one contract file could keep the server busy without an end, and a person with a "Cannot see" list could read the old name of a moved file that they may not see. Three low ones: two are fixed, and the third is limit 4 below.
4. **Accessibility check** (`accessibility-tester`): ten findings, all fixed; most were places where the focus was lost. What stays is under "Limits".
5. **Second look at the fixes** (`code-reviewer`): eight findings, all fixed, with tests. The worst was older than the fixes: a file under 1 MB with one very long server address made dp run out of memory.
6. **Docs against the code** (`docs-drift-editor`): 41 lines changed. The most important was a sentence in MOD-21 that was too strong ("Differences", 11).
7. **Speed and hostile files** (`performance-engineer`): see "Speed" above.
8. **Last code review** (`/code-review`, high), on the whole diff: two findings, both fixed, with tests. An OpenAPI file on a relationship without endpoints watched nothing, and nobody was told. **Remove** on a contract that a newer dp wrote did nothing.
9. **Last security review,** on the whole diff: no high and no medium finding. Two low ones, both fixed, with tests: for a role with a "Cannot see" list, a number in one sentence and the words "dp cannot tell" could say that something hidden is there.

## Differences from the wave file

1. **A mark keeps a list of field names and types** beside the fingerprint (the owner's answer below). The wave file has the fingerprint only, with which dp could say that something changed, but not what. Of a contract with more than 200 fields a mark keeps the first 200, where the chosen answer said that it keeps none.
2. **`dp.contract` is a list.** One relationship often carries several operations or messages, and widening the format later would break it.
3. **One mark for each operation,** and each mark is a merge unit of its own. A change of another operation alarms nobody, and marking on main is no conflict with a draft.
4. **A "Cannot see" list hides parts, not sections.** The wave file has the section among the things such a list can hide. A contract is left out when its relationship, its file, its producer or what holds its data is hidden, and tests check that.
5. **Marking as checked also takes away an acknowledgement** of the same finding.
6. **`--fail-on breaking` also fails** when a contract that was checked cannot be read, when dp could not look at a file or stopped before the end, and when the model holds a contract or a mark that dp cannot read, or a contract of a kind it does not know. Without this, deleting the file would turn a check green.
7. **The home page has no item kind `contract-change`.** Contracts count in the item of the findings, "N findings to look at", so that there is one number for the home page, the bell and the Findings button. When a contract that can break a consumer is among them, the item says how many such contracts there are.
8. **With sign-in on, the bell tells the owner** of the part that uses the contract, or everybody who can open the project when it has none. The wave file says "the people the change concerns".
9. **Two rules more than planned:** `contract/unchecked` and `contract/unreadable`.
10. **Files that move** are followed, which the wave file does not mention.
11. **The way a line points still counts in two places.** The answer to Q13.2 says that dp finds who is affected through endpoints and data, not through which way a line points. The direction is used only to know which end offers an API, and who gets a message on a line that has no data letters; with letters it does not count. The letters of Wave 4 are what says who writes and who reads, although the wave file said that they are not needed.
12. **Not built:** the button that makes a sample from a call, which the wave file calls a small addition if it fits.
13. **The finding about a live call needs more than `open`,** which the wave file names: the permission `testing`, this computer and sight of the whole model, as the calls themselves do.
14. **Smaller:** the test of live calls uses a model of its own and not the demo (the demo was tried by hand), and the contract files of the tests are in `tests/unit/contractFixture.ts`, not in `tests/fixtures/contracts/`.
15. **Stop and ask if:** none fired.

## Limits and not verified

### What dp does not find

1. **JSON only.** No YAML, AsyncAPI or protobuf. A file over 1 MB is not read.
2. **Consumers in other projects of a hub** are not found.
3. **A type that allows more than before counts as breaking,** for example text that may be `null` now. (Changed after the merge, see "Questions".) Among "impact unknown" are a field of an answer that is not always there any more, a field of a request that is new and optional, and a new way to sign in.
4. **A reference to another file is not followed.** A change behind it gives no finding, and `--fail-on` passes; the text of the use and `dp contracts` say that dp does not look there. A path that is wholly in another file reads "cannot be read".
5. **"As checked" says that the file is as it was when somebody looked,** not that the code still fits it. dp also does not know which fields a consumer really uses.
6. **An operation that goes from one contract file to another,** while contracts name both, reads "not checked yet", also when it changed on the way. The same holds for moved files that fit equally well.
7. **The line of a person that names no endpoint and no data, and a line to a whole system** when another line says which part of it is meant, are not counted under "dp cannot tell".
8. **One relationship keeps at most 60 marks,** so of more than 60 things some stay "not checked yet". One mark keeps at most 200 fields; a change beyond them reads "impact unknown".
9. **`dp diff --no-code` reads no contract file,** so it names only consumers of changes in the model.
10. **A file whose operations share a very long text or list through references** is "too large to compare", also below 1 MB, and so is one with more than 100,000 values, 200 levels, 10,000 operations or 500,000 parameters.
11. **Very large models:** a run that ends at 5,000 uses is worked out again each time the bell asks (about 75 ms in the model measured), and thousands of lines that write one topic, each with a contract of its own, give answers of many megabytes.

### People and roles

12. **A person who cannot see the producer** is not told that something they see is affected.
13. **A person with a "Cannot see" list** cannot acknowledge a finding about a contract, and reads "Not checked yet" for a file that moved, until somebody marks it. Marks of a file they cannot see stay until somebody who sees everything marks that relationship.
14. **Who checked** is the signed-in name, or the name git has on this computer, and is not verified. An owner is a text, so a team's name matches no account.
15. **BMO's `challenge`** gets dp's findings, and these can name a contract's file and fields.

### The page

16. **Lenses that a project saved before** have the section Contract off until somebody ticks it.
17. **At 200% zoom on a window of 1,440 px** the app shows no side panels, as before, so the section cannot be reached there. Marking on the Findings page works.
18. **Badges come after all lines** in the order of the Tab key, and the apply and update dialogs go from a heading of level 2 to one of level 4, as their neighbours do.
19. **Every page over the diagram covers the top bar, the bell included,** for the mouse, as before this wave (seen on Findings, Decisions, Rules, Metrics and Notes). The keyboard reaches the bell. So to read a notice about a contract with the mouse, close the page first.
20. **System Testing's call panel** has no note about the shape of a call; only Findings has it.
21. **A contract file that is a link into a folder with a dot name** which dp does not open by itself reads as not checked, also when the project added that folder to "Dot files dp may read". Only "Consumers to tell" in the app reads it then.

**Not tried:** a real screen reader, forced colours, Firefox and Safari for the new page parts, Linux by hand, a stronger model for BMO, and the GitLab example of `demo/ci-examples/` on a GitLab server.

The rows for the [manual test plan](../manual-test-plan.md) are there: MT-DRAFT-719 to 734, and a part "Contracts" in its section 31.

## Notes for the release entry

- **Added:** contracts on a relationship: an OpenAPI or JSON Schema file (JSON), a sample file or the relationship's example data. When one changes, dp says so to each part that uses it, on the diagram, in Findings, on the home page and in the bell, until somebody presses **Mark as checked** or acknowledges it. dp tells a change that can break its users from one whose effect it does not know.
- **Added:** `dp contracts`, with `--fail-on breaking` for CI.
- **Added:** "Consumers to tell" before a draft is applied or updated, in its change list and in `dp diff`: who uses an endpoint, a message, data or a contract that the change touches. It needs no contract.
- **Added:** while System Testing runs, a finding when a call does not look like the example data of its relationship.
- **Changed:** the lenses Engineer, Architect, DevOps and Security show the section Contract. `dp export html --without contracts` now leaves contracts out.

## Questions

**One question for the owner,** open when the wave was merged. Should a type that only allows more, for example a request field that was text and may be `null` now, still count as breaking? The answer to Q13.5 names "a type change" without exceptions, so dp counts it, and reports one too many rather than one too few. The first code review asked for the finer rule.
It was OQ-MOD-5. The recommendation: count it by direction. For what is sent, breaking only when a type that was taken is not taken any more; for what is received, only when a type can come that could not before; a whole number counts as a number.

**Answered on December 27, 2026,** after the merge: "Yes go with best reasoning". Built the same day on a branch of its own, before the release; the rule as it is now is in MOD-21 of [decisions.md](../decisions.md).

One question was asked before the build, on December 27, 2026. The question and the answer as given:

- **Question:** "When a consumer presses "Mark as checked", what should dp remember? You approved storing a fingerprint (Q13.3), but a fingerprint only shows that the contract changed, not that e.g. the field `total` was removed. To name breaking changes (Q13.5), dp also needs the old field list."
  - "Fingerprint + field list (Recommended)": "Stored on the consumer's line in workspace.json: field names and types only, never values. Works without git and in CI with a shallow clone. Cost: roughly 1 KB per 40 fields for each consumer line, and that text shows up in git diffs. Very large contracts keep only the fingerprint and read "impact unknown"."
  - "Fingerprint only, old version from git": "The model file stays small: dp searches the contract file's git history for the version that matches the fingerprint. Without that history (a shallow CI clone, no git, uncommitted changes), dp can only say "changed, impact unknown", so `--fail-on breaking` could miss a break in CI."
  - "Fingerprint only, no field names": "The smallest build: dp says that a contract changed, and never which field or whether it breaks. This drops the breaking-change classes you approved in Q13.5."
  - **Answer:** "Fingerprint + field list (Recommended)"

### Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

#### ★Q13.1 Which contract formats first?

**Analysis** [Fact]

- No schema exists today:
  - `dp.endpoints` is a method and a path (`src/shared/types.ts:445-448`);
  - `dp.example` is a sample.
- There is no YAML library; the scan reads YAML line by line.

**Options**

- OpenAPI and JSON Schema in JSON first.
- YAML through a new dependency.
- AsyncAPI and protobuf later.
- As a weak fallback, the top-level shape of the samples (`ui/src/inspect/SamplePayload.tsx:26-33`).

**Recommended.** JSON first, and ask you before adding a YAML dependency. Are your OpenAPI files YAML?

**Owner's thinking:** Go with what you think is best.

**Applied.** JSON only (OpenAPI and JSON Schema); no YAML dependency in this wave, so the server keeps three runtime dependencies. **Trade-off:** most real OpenAPI files are YAML, so those teams export to JSON in CI first. Reading YAML directly is a planned feature, and the dependency is then your decision.

#### ★Q13.2 What "the output of service A" means

**Proposed.** A's output is three things:

1. **The responses of A's endpoints,** read by the callers.
2. **The messages A publishes,** read by whoever reads the topic, through the broker (COD-08 `via`).
3. **The data A writes,** read by its readers (HUB-06).

So dp finds who is affected through endpoints and data, not through which way a line points.

Requests and responses break in opposite ways:

- a new required request field breaks callers;
- a removed response field breaks readers.

**Recommended.** Yes.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: a service's output is its endpoint responses, the messages it publishes and the data it writes.

#### ★Q13.3 How a consumer marks a change as checked

**Proposed**

- The consumer's line stores the fingerprint it has checked (`dp.contract.seen`).
- When the current fingerprint differs, the consumer "needs a look".
- "Mark as checked" is an ordinary model edit: `draft.edit` in a draft, `edit` on main.

**Recommended.** Yes.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: the consumer's line stores the fingerprint it has checked (`dp.contract.seen`).

#### Q13.4 How people are told

**Recommended**

- A computed "needs a look" item, on the home page and in the bell's "Now".
- A badge on the consumer.
- Notifications (Wave 34).
- `dp contracts --fail-on breaking` in CI.
- No email, chat or webhooks: the bell keeps no stored list per person (CAN-11).

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: a computed 'needs a look' item, a badge, notifications and `dp contracts --fail-on breaking`. No email or webhooks. No linked work (not in 1.0.0).

#### Q13.5 Breaking changes

**Recommended.** For JSON Schema and OpenAPI, dp computes these:

- a removed field;
- a type change;
- a new required request field;
- a removed endpoint.

Anything else is "changed, impact unknown".

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: removed fields, type changes, new required request fields and removed endpoints; anything else is 'changed, impact unknown'.

## Feedback

_(empty: for the owner)_
