# Wave 11 review: BMO reviews

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 11, BMO reviews (new decision COD-18; changes to MOD-14, MOD-19, MOD-20, REC-04, REC-05, REC-06, COD-08 to COD-12, COD-14 and PRO-18) |
| **Release**   | 0.12.0 (with Waves 9, 18, 17, 19)                                                                     |
| **Branch**    | `feat/w11-bmo-reviews`, in its own worktree                                                           |
| **Merge**     | not merged yet                                                                                        |
| **Size**      | planned M; built as L: about 5,000 lines added in `src/` and `ui/src/` (59 files), about 3,600 in the tests |
| **Real runs** | One hand-off run and one local run with Ollama for each of the three tasks. See "BMO" below           |

## What was built

BMO can now be asked three things about one part of a design: is a problem there, are the accepted decisions followed, and how many stars would it give. dp's own check stands beside each answer about a problem or a decision, and the stars there are now beside each proposal. Nothing goes into the project until a person takes a row over, and then it is that person's.

### Three tasks (`src/assistant/`)

| Task | Asked about | BMO answers for each |
| --- | --- | --- |
| `antipattern-review` | dp's list of 12 problems, reference notes | Present, Possible, Not found or Can't tell, with reasons and what it would do |
| `check-decisions` | accepted decisions | Holds, Possibly violated or Can't tell, with reasons; "superseded" or "deprecated" as a suggestion only |
| `propose-ratings` | one system, container or component | current and needed stars for the characteristics that matter most, at most 12, with reasons |

1. **A part is required:** a system, a container, a component, a diagram, a selection of 1 to 50 boxes and lines, or what the open draft changes. The whole model is refused. One request asks about 1 to 20 things.
2. **What BMO reads** (`reviewBlocks.ts`): the part, dp's open findings and coupling figures for it, the decisions about it, notes, comments of people who may edit the model, and code excerpts with key code first. The preview shows it and names what was left out.
3. **What it never reads:** your own verdicts and notes on a review, the checklist, "My notes" of a reference note, acknowledged findings, who set stars, attached files, Markdown documents, and what stands under "Sensitive information". A finding about sensitive data is told by its check and its boxes only.
4. **The answer has a fixed shape** (`answerShape.ts`, `reviewAnswer.ts`), which also goes to the provider and into the hand-off folder. A wrong shape is refused whole, with a text to paste back.
5. **A verdict that names a problem needs a reason dp can check.** Without a valid citation the row stays on view, says so, and cannot be taken over. For "Possibly violated" the text of a decision is no such reason, except in a review of what a draft changes.
6. **Each problem or decision asked about has one row** (`reviewRows.ts`). "No answer." is said, and what was answered without being asked is listed apart.
7. **The other prompts are as they were:** `PROMPT_VERSION` and all other templates did not change.

### dp's own word beside BMO's (`src/core/modelRun.ts`, `src/core/designReview.ts`)

1. **One run of dp's checks for each request,** on the model and its decisions alone. What needs code, a scan or files is "not checked", with the reason.
2. **When the two disagree, the row says so:** "dp's own check found nothing here; BMO says "Possible"."

### Is a decision followed? (`src/shared/compliance.ts`, `GET /api/decisions/compliance`)

1. **A decision names a rule by its ID** in its Compliance section (`structure/cycle`; an ID of one word, such as `people`, only between backticks). The editor has "Add a rule".
2. **An accepted decision reads "Possibly violated"** where such a rule has an open finding on one of its parts, or anywhere if it names no part. An acknowledged finding is no violation. What dp could not check reads "not checked".
3. **No LLM is needed.** A rule that is off runs for this question only, but never one that a person switched off.

### Where people use it (`ui/src/`)

1. **The start form of a review** takes accepted decisions as rows, and components, diagrams, selections and a draft's changes as parts for BMO. "Start the review" keeps rows on the checklist. "Ask BMO about N problems" keeps nothing: the answer shows in the sheet, where single rows can go to the checklist or become a comment.
2. **A started review** has "Ask BMO about these rows". Each row shows BMO's answer under dp's, and "Use this answer" fills the verdict and a note that can be edited. Rows made from findings and rules stay dp's own.
3. **A review of the whole model** is asked part by part. The page says which parts were asked.
4. **The Decisions page** has "Check decisions", "Is it followed?" and the mark "Possibly violated".
5. **The Characteristics page** of one part has "Ask BMO for ratings": a tick for each current and needed value, and Accept for each row.
6. **Ways in:** the Review, Rules, Characteristics and Decisions pages, the BMO menu, a right-click on a box, a diagram or a selection, and the panel of a draft.
7. **dp does not store BMO's answers.** On a started review they stay until you reload the page or sign out, else until you close BMO's window. The page names the reload. With your own agent, the prompt and its answer stay in the hand-off folder until the next one.

### Elsewhere

1. **`dp bmo run`** has the three tasks, with `--entries` and `--decisions`. Beside each row about a problem or a decision it prints dp's own word.
2. **Tasks and comments made from BMO's words** are marked "BMO suggested:". They are no evidence for an import (COD-03).
3. **A static export** has none of BMO's answers. With `--without decisions` it leaves out rows about decisions, and its report counts tasks and comments that can repeat what was left out.
4. **The demo:** decision 0005 names a rule, `demo/bmo-example/` has a review with its reply, and the tour has stops 30 and 31. They need no LLM.
5. **The evaluation** has seven new cases, 39 in all.

### Decisions and planned features

COD-18 holds the decision. MOD-14, MOD-19, MOD-20, REC-04, REC-05, REC-06, COD-08, COD-09, COD-10, COD-11, COD-12, COD-14 and PRO-18 say what changed, and `docs/decisions-history.md` has a line for each. `docs/determinism.md` has the new rows, and the security model in `docs/CONTRIBUTING.md` says what a review sends. [Wave 19](wave-19-lenses-for-roles.md) says what it has to hide there. The manual test plan has section 15c, rows MT-DRAFT-611 to 629.

### Public surface

`tests/fixtures/surface.json` changed on purpose:

- one route, `GET /api/decisions/compliance` (open, as every read of a project), because the pages ask for this only while they show it;
- three names for `dp bmo eval --task`: `antipattern-review`, `check-decisions`, `propose-ratings` (`dp bmo run` takes a task as its argument, which the snapshot does not list);
- two flags of `dp bmo run`, `--entries` and `--decisions`, to say what is asked about.

No permission, exit code or `dp.*` key is new. A review row can have `from: "decision"`, and a task `source: "bmo"`; dp 0.11.0 opens both and keeps both (tried on a copy of the demo): the row has its text, the verdict and the note there, but no link to the decision and no word of dp's, and the bell counts the open task as a question from BMO. `tests/fixtures/compat/` is untouched.

**README:** one sentence more under "See what needs a look": BMO can look for common problems too. A caption is shorter, so that the page stays within its limit of 1,500 words. The pictures of the Decisions and the Characteristics page are new, because both have a new button (`npm run make-screenshots -- decisions characteristics`).

## How it was checked

- **CI.** Every step passed on `45befe6`: 8,350 unit, API and CLI tests, 1,041 browser tests, the demo, the package. After that commit only documents and two pictures changed, and the unit tests ran once more.
- **Time budgets.** The test files with time budgets ran alone, as before. Beside all other tests, two older tests failed now and then in this wave (`bmo-command-security.test.ts` and `bmo-conversation-api.test.ts`); alone they pass.
- **Tests.** `tests/TESTS.csv` went from 7,031 rows to 7,256. New: 17 unit test files (14 `tests/unit/bmo-review-*.test.ts`, `decision-compliance.test.ts`, `follow-text.test.ts` and `review-menus.test.ts`) and three browser files (`bmo-review.spec.ts`, `bmo-review-keyboard.spec.ts` and `bmo-decisions-ratings.spec.ts`). Agents that did not build the feature wrote most of them.
  - One older test, "the apply dialog fits the window…" in `layout.spec.ts`, failed once in the full runs. While a draft loads, the strip above the diagram fills in and its **Apply…** button moves, so a click in that moment misses it. With that moment forced, it fails on the build of `main` too. The test now waits until the strip is complete.
  - `bmo-review-bytes.test.ts` builds each prompt twice and compares the bytes. `bmo-review-other-tasks.test.ts` holds the hashes of what explain, ask and challenge send, so that a change there is noticed.
  - `bmo-review-speed.test.ts` holds the time that 640 wrong citations may take.
- **By hand,** on scratch copies of the demo:
  - stops 30 and 31 of the tour, step by step as written, on a new demo folder. Two sentences of the tour were corrected;
  - a review of a part with 5,000 lines: the request was planned in 567 ms;
  - a review row about a decision and a task with BMO's words, made by this version and opened with 0.11.0;
  - pictures of the Decisions and the Characteristics page.

### BMO

- **`dp bmo eval demo --canned`:** all 222 answers in 39 cases scored as their kind says.
- **Hand-off, by hand, one run of each task:** dp caught a wrong citation, stars off the scale, a characteristic that does not exist, a decision that was not asked about, and a wrong field.
- **Local, with Ollama and `gemma3:1b`, one run of each task:** each works from end to end. The model is weak: rows without a valid citation had no action, as they should.
- **No strong model was tried.** Whether BMO's verdicts are good is not known.

### The reviews

1. **Before the build:** the `architect-reviewer` agent read the plan against the settled decisions and the code. It found no conflict and several places that would have worked wrongly, such as an answer shape that no provider would have been told. The plan was changed, and the owner approved it.
2. **First code reviews** (the `code-reviewer` agent), one of the server and one of the pages.
   - The server: three important findings, all fixed. A decision chosen for a part it is not about read as clear; it reads "not checked" now. The decisions about the container of a removed component were left out. Comments left out by the comment rule were not counted.
   - The pages: eight important findings, all fixed. The worst: typed text was lost when another button was pressed, and an answer went to the version on screen when it arrived, not the one it was asked in.
3. **First security review** (the `security-auditor` agent), of the server code. Nothing high or medium. Four low ones, all fixed: two about line breaks in a file that could write a row of their own into the prompt, one about the time that many wrong citations take (17.4 s before, 1.2 s now), and one about what a static export can still name.
4. **Accessibility check** (the `accessibility-tester` agent). Fixed: an answer is announced, the focus goes back to where it was, Escape closes only the panel it is in, and a rule is not added by moving through a list with the keyboard. What stays is under "Limits".
5. **Last code review** (`/code-review`, high), on the whole diff. Three findings, all fixed, with tests:
   - a finding on another line between the same two boxes counted for the line that was asked about;
   - of two decision files with one number, the one that is not accepted could stop a review from starting;
   - the titles of two checks named data that is marked sensitive. That data goes to BMO with its element anyway, as before, but the decision says that a finding never names it.
6. **Last security review** (`/security-review`), on the whole diff: no finding.

## Differences from the wave file

1. **"Use this answer" is new** (the owner's answer 1 below). The wave file had only the two actions.
2. **BMO also answers dp's own list of 12** (answer 2).
3. **A review of the whole model is asked part by part,** and the person picks each part (answer 3). The wave file had a planned series of turns.
4. **`propose-ratings` takes one element,** not any scope: stars belong to an element.
5. **dp's findings are cited through the element they are about,** not as findings of their own.
6. **A decision that names no part is checked on the whole model** by dp's rules. The wave file did not say.
7. **The label "proposed by BMO" has other words.** The page says "BMO says" beside a verdict and "BMO proposes" beside stars, and a task or comment starts with "BMO suggested:".
8. **"Check against anti-patterns" is called "Ask BMO about N problems".** It stands on the same form as the review by hand.

## Limits and not verified

1. **Whether BMO is right is not known.** The evaluation scores citations and facts, not verdicts or stars, and no strong model was tried. A row can be well cited and still wrong.
2. **dp's word beside BMO's looks at the model only.** Where a check needs code or a scan, the row says "not checked", also when the Findings page has a result.
3. **A component, a diagram, a selection or a draft's changes** cannot be the part of a review on the checklist. You ask about them from the start form, about one decision from the Decisions page, or with `dp bmo run` (a component or a diagram). The answer shows in BMO's window and does not stand beside stored rows. A review of the whole model can be asked about diagram by diagram, and has the answers in its rows.
4. **There is no queue** that walks through all parts of the model, and a request that is too large for the model's context window is refused, not split. The message says what to make smaller.
5. **Stars for a component** can be asked for with `dp bmo run propose-ratings` only: the Characteristics page takes a system or a container.
6. **The CLI** has no review of what a draft changes, and reads the project's own reference notes only, not the hub's.
7. **A row of an old review keeps the number of its decision.** If the number goes to another decision later, the row shows that one's title.
8. **Of two decision files with one number,** a review offers and shows only one: the first that is accepted. `dp check` reports the double number.
9. **A comment made from a review row** can hold the person's note, and goes to BMO by the rule for comments, as any comment.
10. **"Review the selection with BMO"** is there for two or more selected boxes, unless all are people. One selected line does not have it.
11. **A rule in underscore italics** (`_structure/cycle_`) is not read in a Compliance section. Backticks, bold and plain text are.
12. **`draft-summary` and `decision-from-draft`** still send the changed addresses, examples and sensitive information of a draft, as before this wave. BMO's reviews do not.
13. **A review that somebody deletes while BMO works on it:** the answer shows in BMO's window, which still says that the rows of the review show it. Only **Copy** keeps it.
14. **From the accessibility check,** all older than the wave: a right-click menu does not tell a screen reader which entry is active, thin border lines have low contrast, some chips and the "×" on the Decisions page are small targets, and a heading level is skipped in BMO's preview.
15. **Older, seen on the way:** `dp bmo eval --preview FOLDER` ends with a stack trace when the folder does not exist. The **Apply…** button of a draft moves while the draft loads, so a quick click can miss it. In the demo, the Statement Job says "one run per month" and decision 0003 says nightly.
16. **Not tried:** a screen reader, the new pages in Firefox and Safari (their browser tests run in Chromium), and Windows (which dp does not support). No team has worked with the reviews yet.

## Notes for the release entry

- **Added:** BMO reviews one part of a design. It says for each problem (dp's list of 12 or your reference notes) whether it is there, for each accepted decision whether it is followed, and it proposes stars for characteristics. Each answer has reasons that dp checks, and dp's own result stands beside each verdict. Nothing goes into the project until you take a row over. A decision can name one of dp's rules in its Compliance section, and dp then says when the model breaks it, with no LLM. Accepted decisions can be rows of a design review. `dp bmo run` has the tasks `antipattern-review`, `check-decisions` and `propose-ratings`, with `--entries` and `--decisions`.
- **Changed:** an accepted decision shows on its page what dp's rules say about it: "Possibly violated", or that it names no rule.
- **For people who upgrade:** nothing to do. An accepted decision whose Compliance section already holds the ID of a rule can now read "Possibly violated". dp 0.11.0 shows a review row about a decision without its link and without dp's word, and counts an open task with BMO's words as a question from BMO.

## Questions

No question is open. Three were asked before the build, on December 24, 2026. The owner's answers as given:

- **May a person take BMO's answer over as their own with one press?** Answer: "Yes, row by row (Recommended)": "Use this answer" fills in the verdict and a note you can edit. It is then your answer, under your name. That BMO proposed it is not stored, as already decided for ratings.
- **Should BMO also answer dp's own "Design review" list of 12 problems?** Answer: "Yes, the 12 as well (Recommended)". Rows made from findings and rules stay dp's own.
- **How should a review of the whole model use BMO?** Answer: "You pick each part (Recommended)": you choose a part, look at the preview and send it. The rows collect the answers per part, and the page shows which parts were asked.

### Questions, options and answers (from the wave file)

_The owner's words as written._

#### ★Q11.1 The anti-pattern review needs a scope

**Analysis** [Fact]

- A run over the size limit is refused: Wave 33 splits chat questions, imports and label suggestions only.

**Proposed**

- **You pick entries from the library.** Entries marked "check by default" are pre-selected.
- **You pick a scope:** a diagram, a selection, a container or a draft.
- **The run uses Wave 1's fixed template and citations.**
- **Each entry gets a result:** "present", "possible", "not found" or "can't tell", with cited evidence.
- **dp's own findings are shown beside it,** and any disagreement is pointed out.

**Recommended.** Yes.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended. The pack holds the scope's key code and Wave 7's coupling. A whole-project review is a series of scoped turns (Wave 33).

#### ★Q11.2 Where the results go

**Recommended.** They show in a sheet. Nothing is written unless you press one of these actions:

- add as a risk (not offered: planned);
- add as a checklist item;
- add as a comment.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended, without 'add as a risk' (risk storming is planned) and without linked work (not in 1.0.0).

#### Q11.3 Proposed ratings and suggested risks

**Recommended.** Accepted row by row, and labelled "proposed by BMO" until then.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: ratings accepted row by row (in 0.25 steps), labelled 'proposed by BMO' until then. Suggested risks wait for risk storming.

#### ★C7. How does BMO tell that a decision is "broken or violated"?

**Analysis** [Fact]

- A decision links to elements and relationships it is about, with a status, alternatives and triggers (REC-04). `decisionsAbout` finds the decisions for an object (`src/core/decisions.ts`).
- Nothing today compares a decision with the model or the code.
- Wave 3 adds an optional Compliance section that can name a rule (Q3.6). Wave 8 adds rules that produce Findings.

**Options**

1. **Computed only.** A decision whose Compliance names a rule shows "possibly violated" when that rule has a finding on one of its targets. No BMO.
2. **BMO only.** BMO reads the accepted decisions in a scope and the model and code, and gives a verdict per decision with citations (present, possible, not found, can't tell), like the anti-pattern review.
3. **Both,** with disagreements pointed out, as Wave 11 already does for anti-patterns.

**Recommended.** Option 3. It is a task in this wave (`check-decisions`). A decision with no Compliance rule is checked by BMO only, and labelled as proposed.

**Owner's thinking:** Yes.

**Applied.** Option 3: a computed "possibly violated" signal plus BMO's check, disagreements shown, on the model and the code. It is the `check-decisions` task.

## Feedback

_(empty: for the owner)_
