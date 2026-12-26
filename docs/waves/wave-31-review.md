# Wave 31 review: design review by hand

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 31, design review by hand (decision REC-05; changes to REC-01, REC-06, MOD-19, MOD-20, COD-03 and PRO-18) |
| **Release**   | 0.11.0 (with Waves 6, 7, 8)                                                                           |
| **Branch**    | `feat/w31-design-review`, in its own worktree                                                         |
| **Merge**     | PR #83, merge commit `840dc33`, December 24, 2026                                                     |
| **Size**      | planned S to M; built as M: about 4,200 lines added in `src/` and `ui/src/`, and about 3,900 in the tests |
| **Real runs** | The wave calls no LLM and changes no prompt. See "By hand" for what was tried                         |

## What was built

A person reviews a design without an LLM: a list of problems to look for, answered one by one, with what dp's own checks say beside each. The team keeps the answers with the project.

### A review (`src/core/designReview.ts`, `src/core/checklist.ts`)

1. **A review is rows on the checklist,** one file per row in `architecture/checklist/`, as every item. The fields are additions: `review` (the review's ID, its scope, the draft, where the row comes from), `verdict` with who and when, `comment`, and `followUpOf` on a follow-up. dp keeps what a newer dp wrote there.
2. **Rows come from four places:** dp's "Design review" list of 12, reference notes (those marked "Pre-selected for review" are ticked), open findings, and rules. The scope is the whole model, a software system or a container, on main or in a draft.
3. **The 12 rows name the problem to look for,** so "Present" always means something to act on. The topics are structure, coupling, data, failure, security and decisions. Eight of them have a rule of dp beside them.
4. **Four answers:** Present, Possible, Not found, Can't tell, with a note. An answer ticks the row. "Does not apply" sets it aside.
5. **Limits:** 200 rows in a review and 2,000 rows in a project. They take no room from the other 2,000 items.

### What dp says beside a row (`src/server/findingsRun.ts`)

1. **Found, acknowledged, nothing found, gone, not checked and why, switched off, or no check for this.** One run of the checks for each request, never stored. dp's word and the person's answer stand side by side, and neither changes the other.
2. **A rule that the project has not on runs for this review only.** One that a person switched off does not run, and the row says so.
3. **dp never says "nothing found" where it could not look.** So each finding records every element it is about, also those its evidence has no room for, and a run lists what it could not tell.

### From an answer to something to do

1. **Turn into a comment:** an ordinary comment on what the row is about, else on what the review is about, else on the landscape diagram.
2. **Follow up:** an ordinary open task, in the section "Follow-ups from design reviews". It counts in the number on the Checklist button. The rows do not.
3. **Acknowledge** a finding, as on the Findings page, where the project has its rule on.

Nothing is written before the press. Deleting a review keeps its comments and follow-ups.

### The page (`ui/src/pages/ReviewPage.tsx`, `ReviewStart.tsx`, `ReviewRow.tsx`)

1. **`p=review`** lists the reviews, `p=review/new[/<element>]` starts one, `p=review/<id>` is one.
2. **Ways in:** the checklist card, "Review a design" on the Findings page, "Review this design" in the right-click menu of a software system or container, and Ctrl/Cmd+K.
3. **A review of a draft is answered in that draft.** Elsewhere it reads as text with "Open the draft", and it stays as a record when the draft is gone. A new draft never takes the ID of a draft that a review names.
4. **Half-typed text is kept.** Leaving asks first. A save that waits goes to the version it was made in. When another person changes the same row meanwhile, the page shows what they wrote and asks before your note replaces theirs.
5. **People without `checklist`,** a read-only server and a git version show everything as text.

### Elsewhere

1. **`dp checklist`** prints each review after the items: rows, answers, notes. `--json` has them under `reviews`.
2. **The static export** has no Review page. With `--with checklist` the card shows the reviews as text. Reviews of drafts are left out, and so are the rows that repeat what a `--without` choice leaves out, with their follow-ups. The report counts them. Comments made from such rows stay, and the report says so.
3. **An import never uses a review:** no row, note or follow-up is evidence or goes into a prompt.
4. **"Clear done" leaves the rows alone.**
5. **The demo's tour** has stop 28: review Internet Banking System by hand.

### Decisions and planned features

REC-05 holds the decision. REC-01, REC-06, MOD-19, MOD-20, COD-03 and PRO-18 say what changed, and `docs/decisions-history.md` has a line for each. `docs/determinism.md` has three rows. [Wave 11](wave-11-review.md) builds on it, and [Wave 19](wave-19-review.md) hides rows by role. The manual test plan has the rows MT-DRAFT-580 to MT-DRAFT-595.

### Public surface

`tests/fixtures/surface.json` changed on purpose: six routes.

| Route                              | Permission  | Why it is there                                                                     |
| ---------------------------------- | ----------- | ----------------------------------------------------------------------------------- |
| `GET /api/reviews/choices`         | open        | what a review of a scope can be made of                                             |
| `GET /api/reviews/:id`             | open        | the rows, and what dp says about each                                               |
| `POST /api/reviews`                | `checklist` | start a review, whole or not at all                                                 |
| `DELETE /api/reviews/:id`          | `checklist` | delete it, whole                                                                    |
| `POST /api/checklist/:id/follow-up` | `checklist` | a task made from a row                                                             |
| `POST /api/checklist/:id/comment`  | `comment`   | a comment made from a row; the one change of a checklist file that `comment` allows |

An answer and a note go through `PATCH /api/checklist/:id`, which takes `verdict` now. No `dp.*` key, command or flag is new. Item files of older versions open and save byte for byte as before (`tests/fixtures/compat/` is untouched).

**README:** "See what needs a look" says that you can review a design yourself, and the picture of the Findings page was taken again, because it has a new button. Some sentences elsewhere are shorter and one caption is gone, so that the page stays within its limit of 1,500 words.

## How it was checked

- **CI.** Every step passed on `5cc4bf2`: 7,632 unit, API and CLI tests, 925 browser tests, the demo, the package. The first full run, before the last code review, passed too (7,629 and 922).
- **Time budgets.** The three test files with time budgets ran alone, as before. In a run beside other programs, one of them was over its budget by 0.3 ms ("L findings, every preset", 420 ms); alone it takes 222 to 241 ms.
- **Tests.** `tests/TESTS.csv` went from 6,471 rows to 6,674. Ten new unit test files (`tests/unit/review-*.test.ts`) and `tests/browser/review.spec.ts`, written by agents that did not build the feature. The tests for the last code review's findings were written with their fixes.
  - 24 deliberate breaks of the code, one at a time (the version checks, the four permissions, the rollback of a comment, the filter that keeps a review out of an import, and others), were each caught by a test.
  - `tests/unit/scale.test.ts` opens a review of one container with a row for every rule on the large generated model (5,000 elements, 20,000 lines). It takes about 210 ms; the budget is 630 ms.
- **By hand,** on scratch copies of the demo, with the final server code:
  - a review of Internet Banking System with rows from all four places, and one of a draft; answers, follow-ups and comments; a row of the draft's review refused from main;
  - six exports with different `--with` and `--without` choices, with the written files searched for the texts of rows, notes, follow-ups and comments: what the report says is what is there;
  - `dp checklist` as text and JSON;
  - the prompt of an import built after the reviews: nothing of a review is in it;
  - in the built app, by scripts in a browser: about 100 checks, the focus at five window sizes, with answers of the server held back while the person went elsewhere;
  - stop 28 of the tour, step by step, on a new demo folder.
- **BMO.** No prompt changed. `dp bmo eval --canned`: every canned answer scored as its kind says (180 answers, 32 cases).

### The reviews

1. **Before the build:** the `architect-reviewer` agent read the plan against the settled decisions and the code. The plan was changed for its findings, and the owner approved it, with the wording of the 12 rows.
2. **First code review** (the `code-reviewer` agent). Six important findings and four small ones, all fixed. The worst: dp could say "nothing found" for a part of the design that a finding was about, in three ways (a finding about the whole project, sensitive data that is reached another way, a loop seen from the container that makes it). The others: the filter "Open" could drop a half-typed note; a late answer of the server moved a person who had left the page; a save that waited went to the version on screen at its turn.
3. **First security review** (the `security-auditor` agent). Nothing high. One medium: an export left out the rows of a draft's review and not the follow-ups made from them. Fixed, and the report says what stays. Five low ones, fixed: rows that repeated what `--without` leaves out, an old `checklist.json` that came back, two slow paths, and a word from a file used as the name of a group. One proposal was not taken: a limit on the rows that dp reads from files. Every item file has been read without one so far.
4. **Accessibility check** (the `accessibility-tester` agent). One problem that had to be fixed, three that should be, seven small ones: all fixed but two. The answers are a group of radio buttons, so an arrow key both moves and chooses, as such a group does. The other is older than this wave.
5. **The testers** found three more places where dp said "nothing found" and could not know: a flow that mixes levels, with more boxes than its evidence names, and sensitive data on another person's way, also once it is acknowledged. They also found a sentence of the page that said "found nothing" where nothing was checked, a cut that split an emoji, and a review that kept the old name of a renamed draft. All fixed, with tests.
6. **Last code review** (`/code-review`, high), on the whole diff. Four important findings, all fixed, with tests:
   - a container was told "nothing found" although its own line is part of a finding that counts its whole system;
   - text typed in a comment or a follow-up went away when another person did the same first;
   - a note replaced the note that another person had saved meanwhile, with no question;
   - the place chosen for a comment changed to another box when a finding was acknowledged while the form was open.
7. **Last security review** (`/security-review`), on the whole diff: no finding.

## Differences from the wave file

1. **The list of 12 is not a starter list** (`STARTERS`). A project adds a starter list once, and a review can be made many times.
2. **The section is "Design reviews",** not "Design review: <scope>". The scope is a field of the row, and its name is looked up, so it follows a rename.
3. **A row never carries the item field `rule`.** Such an item ticks itself. dp's result stands beside the answer, so REC-05's rule holds: no person ticks a rule item.
4. **A "Can't tell" row can become a comment or a follow-up too:** somebody has to be asked.
5. **A follow-up is a task of its own,** not the row opened again.
6. **The rows of the brief were worded as what should be so** ("Each container has an owner"). They name the problem now (the owner's answer below).
7. **"Live" is the current model.** The rules read the code folder only where they did before.
8. **A rule row takes the rule's own explanation as its text,** and a pattern or principle from the library reads "Missing where it would help: …" or "Not followed: …", for the same reason as the 12 rows.

## Limits and not verified

1. **dp 0.10.0 and the new fields.** It drops the review fields of a row that it saves, its "Clear done" deletes answered rows, and it takes the note of a row for an ordinary answer, for the import review and for BMO's next import turn.
2. **The first rename of a new element changes its ID.** A row about it then says that it is not in this version. Checklist items and comments behave so already.
3. **Comments made from a row leave with an export** also where the row does not. The report counts them, and `--without comments` leaves all comments out. Once a review is deleted, its follow-ups and comments are like any other, and the report does not count them.
4. **BMO's context packs mark such a comment as typed by a person,** although it starts with the row's text, which dp wrote. [Wave 19](wave-19-review.md) names it as a limit: a hidden name can stay in such a comment.
5. **Who can read sensitive data:** the check names one way for each of the first five people. For every other container dp says "not checked", also when no person's way leads through it.
6. **A person with `comment` and without `checklist`** can read a review and cannot turn a row into a comment on the page. The route would allow it.
7. **A single row cannot be deleted.** "Does not apply" sets it aside.
8. **Two people on one row:** the page asks only about what it knows. A note that somebody saved a moment ago, and that the page has not loaded yet, is replaced without a question, as everywhere in dp: the last one counts.
9. **In a window under 760 px** the details panel does not open, so "Show the comment" has no thread to go to. The bell behaves the same.
10. **The words of four rows under "What to look for" are new** and were not in the plan: they explain the rows that have no rule of dp.
11. **Not tried:** a screen reader, Safari, Firefox, and Windows (which dp does not support). No team has worked with the 12 rows yet.

## Notes for the release entry

- **Added:** design review by hand. A Review page with a list of 12 problems to look for, reference notes, open findings and rules as rows, for the whole model, a system or a container, on main or in a draft. Four answers and a note for each row, with what dp's own checks say beside it. An answer can become a comment or a task on the checklist. `dp checklist` prints the reviews, and an export with `--with checklist` shows them.
- **Changed:** the checklist keeps fields it does not know, so that files of a newer dp stay whole.
- **For people who upgrade:** a team that shares a project should not mix 0.10.0 and 0.11.0 once it has design reviews (Limit 1).

## Questions

No question is open. Three were asked before the build, on December 24, 2026. The owner's answers as given:

- **How should the rows of the shipped "Design review" list be worded?** Answer: "As the problem to look for (Recommended)".
- **Do unanswered rows count in the number on the Checklist button?** Answer: "No, only follow-ups count (Recommended)".
- **How do people get to the page?** Answer: "No new top-bar button (Recommended)": from the Checklist card, the Findings page, the right-click menu of a system or container, and the Ctrl/Cmd+K search.

### Questions, options and answers (from the wave file)

None open. Settled: a Review page by hand with a "Design review" starter list; Wave 11 adds BMO to the same page; "live" means the current model and code.

## Feedback

_(empty: for the owner)_
