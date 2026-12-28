# Wave 20 review: A real back-and-forth about an existing system

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 20, A real back-and-forth about an existing system ("Talk it through"); COD-13 has a new part, changes to COD-02, COD-03, COD-08, COD-09, COD-10, REC-05 and SEC-04 |
| **Release**   | 0.13.0 (with Waves 14b, 13, 22)                                                                       |
| **Branch**    | `feat/w20-system-conversation`, in a worktree of its own (20a and 20b together)                       |
| **Merge**     | not merged yet                                                                                        |
| **Size**      | planned L; built as L: about 5,800 lines added in `src/`, `ui/src/` and `scripts/`, 3,900 in `tests/` and 4,000 in `demo/` (cases, canned answers and two example rounds) |
| **Real runs** | BMO was available: `gemma3:1b` on a local Ollama, and about 1,270 answers of three Claude models ("Which model for which task") |

## What was built

Much of what matters about a system stands in no file. In **Talk it through** BMO goes through the main model with one person, one part at a time. It says what it sees and asks what the model and the code do not say. What the person answers goes into the later rounds. Nothing reaches the project until the person presses one of four actions.

### The rounds

`src/assistant/talkPlan.ts` (pure, no LLM), `src/shared/talkWords.ts`.

1. **dp plans the rounds** from the model and the last scan: one for each system of the project's own that has containers (for every system when none has any), each container with components, code or a loop, and up to 3 components of a container that are in a loop, have 5 lines or more, or 40 files or more. At most 40; the rest is listed and can be added. Each round says why it is there. The demo has 9.
2. **How many questions a round may ask** is computed: 3, one more at 6 parts inside or 50 files, another at 15 or 200, and one for each thing that does not explain itself (a loop, code that no part has, lines that say nothing, code without key code), at most 8. **More questions** gives up to 4 at a time, at most 16 for one part.
3. **The person can** add a round for any part of the system, skip one, take the rounds in any order, and stop.

### What goes into a round, and what comes out

`src/assistant/talkBlocks.ts`, `talkAnswer.ts`, `prompts.ts` (`talk-system@1`, `talk-container@1`, `talk-component@1`), `runTask.ts`. `talk` is the 16th task of BMO's.

4. **Whose words are whose.** Only what a person typed, and "I don't know", goes into later rounds as what they said. An option they picked and a statement they kept are BMO's sentences, so they stand in another block that says nobody checked them. (An option that they picked and wrote something about stands with their words, marked as BMO's offer.) None of it can be cited.
5. **Statements are checked like every text answer. So is the reason of a question.** A question whose reason points only to things that were not sent is held back and takes no answer.
6. **A text of BMO's that names or was made from a file which is closed by now is not told again.** It is counted and not named.
7. **Each round is previewed and confirmed,** as every request (COD-03, COD-08), and goes by every route: an LLM that dp calls, a command, your own agent, or copy and paste.

### Where a talk is kept

`src/assistant/talkStore.ts`, `conversations.ts`, `src/server/routes/bmoTalk.ts`.

8. **One for each person and project,** in that person's folder of `.dp/bmo/conversations/`, outside git (the owner's answer below). The file is sealed, so dp does not read one that was changed by hand. It is not encrypted.
9. **What a round is told is fixed when it is opened.** So a person can go on answering while their own agent works, and its reply still belongs to its prompt.
10. **Start again** deletes the talk, with the prompt that was written for it.

### The page and the four actions

`ui/src/pages/TalkPage.tsx`, `TalkRound.tsx`, `TalkQuestion.tsx`, `TalkUse.tsx`, `ui/src/hooks/useTalk.ts`, `ui/src/common/talkText.ts`.

11. **Talk it through** on the Import code page, or **Talk about this part…** with a right-click. The rounds stand on the left, the statements with their sources and the questions on the right. Without an LLM the plan shows, and the page says that asking needs one.
12. **Save as a note:** adds to the notes of a part and never replaces them (`POST /api/notes`, `addNote` in `src/core/modelEdits.ts`).
13. **Propose a decision:** a proposed one, with the answer as its context.
14. **Turn into model changes:** the typed words go into the box **Describe the system**, from where the usual preview, draft and review follow.
15. **Add to the checklist:** a question that nobody could answer becomes a task.
16. **The checklist Importing a codebase** has the item "Talk through the system with BMO until you're satisfied." At the end of a talk the page offers to tick it.

### On the command line

17. `dp bmo run talk --element ID` asks one round, prints what BMO sees and asks, and stores nothing. Without `--element` it lists the parts that have a round.

### Which model for which task

`scripts/bmo-compare.ts` (not shipped), and the part "Choosing a model" of the [user guide](../user-guide.md#choosing-a-model).

18. **A table of three Claude models by BMO task,** from the runs below, with the date, the number of runs and how they were judged.
19. **The evaluation reads questions too** (`src/assistant/evalScore.ts`), and has four cases of a talk, so 55 in all.

### Older bugs, fixed on the way

20. **A round, or a part of a split question, could be shown to a role that should not see it** (SEC-04). It was asked under a "Cannot see" list and answered after the person had a role without one; back in the old role, the answer counted as seen under the list.
21. **A dot folder that a project stopped reading** was still named in BMO's prompts, from the checklist and from the guided import (SEC-02, COD-03).
22. **A review of a large part was slow to prepare:** what is in its scope was worked out again for each finding.

### The demo and the docs

Stop 37 of the tour does two rounds with replies that come with the demo (`demo/bmo-example/talk-1-reply.json`, `talk-2-reply.json`), so it needs no LLM. The user guide has the part [Talk it through](../user-guide.md#talk-it-through), the security model in `docs/CONTRIBUTING.md` a part of the same name, and `docs/determinism.md` its rows. Two planned features came out of the comparison: A45 and A46 in `docs/planned_features.md`.

### Public surface

- **Three routes:** `GET /api/bmo/talk` (`open`; the caller's own talk), `PATCH /api/bmo/talk` (`bmo.run`) and `POST /api/notes` (`edit`, or `draft.edit` in a draft). The first two are the talk, the third adds to a note in one step, so that two people do not write over each other.
- **BMO's task `talk`** in `dp bmo run` and in `dp bmo eval --task`.
- **The stored conversation file** has new optional fields: a turn of the kind `round`, with `about`, `asked`, `replies`, `kept` and `closes`, and the record `talk`. The stored selectors have `element` and `talk`. Conversations from before open as they are.
- No new permission, no new `dp.*` key, no change of `workspace.json` or `designperspectives.json`.

**README:** a short paragraph under "Ask a question" says that BMO can ask you too. Other sentences are shorter, so that the page stays within its limit of 1,500 words. No picture shows a screen that changed.

## How it was checked

- **CI.** The full CI steps, run on this computer, passed on the last commit that changes code (`473ae29e`): 11,887 unit, API and command-line tests and 1,263 browser tests, with no failure. Only this file changed after it.
- **Tests.** 179 more than before the wave (127 unit, 30 API, 22 in the browser), 10,027 in all in `tests/TESTS.csv`, where a test that runs over a list is one row. New: nine unit test files (`tests/unit/talk-*.test.ts`, eight of them, and `open-now.test.ts`) and one in the browser (`tests/browser/talk.spec.ts`). One of them, `talk-promises.test.ts`, was written from this wave's promises by an agent that had not written the code.
- **The other tasks' prompts are the same as before:** the hash over the prompts of the 51 older evaluation cases did not change (`talk-promises.test.ts`).
- **Speed,** on a generated model with 5,000 parts and 50,000 files: the plan takes about 0.14 seconds, and 26 seconds before a fix when all parts named the same code folder. A look at a talk with 40 answered rounds takes about 0.2 seconds, saving an answer the same.
- **By hand,** on scratch copies: two rounds on a real server with the local model; two through a command; the demo's two rounds by hand-off and paste, as in stop 37; one on the command line; and a hub with sign-in, where two architects and a viewer each had their own talk.

### BMO with the local model

`gemma3:1b` is a check that nothing breaks, not that answers are good. It ran all 51 older cases and the four new ones without a crash. Of the older ones it got none fully right, and dp held back or could not verify 836 of its 914 statements, parts and lines. In the talk it made up no source, and missed most of what it should have found.

### Which model for which task

- **What was asked.** The prompts of `dp bmo eval`, three times to each of Haiku 5.5, Sonnet 5.6 and Opus 5.6, at the effort "medium", through a coding agent's command line with no tools and an empty folder. Once with the form of the answer enforced, as the Claude API does for dp, and once without, as by hand-off. Haiku also ran at the effort "high". Then nine whole talks on the demo and nine on a model of dp's own code, with the same scripted person for all.
- **How it was judged.** By dp's own scorer. The expected sources and the right verdicts were written down before the first run. Then blind by two readers, an Opus and a Sonnet, who saw three answers in a mixed order and gave marks.
- **Checked by hand:** eight of the readers' remarks, drawn by chance from the low marks. Seven are right by the prompt and the answer. The eighth is a matter of opinion.

| 153 answers in each row | Fully right | Not readable | Held back or not verified | Verdicts right, of 36 | List price of one |
| ----------------------- | ----------- | ------------ | --------- | --------------------- | ----------------- |
| Haiku, by hand-off | 48 | 16 | 86 of 982 | 24 | $0.003 |
| Haiku, form enforced | 63 | 3 | 82 of 1,064 | 24 | $0.003 |
| Haiku, form enforced, effort "high" | 68 | 1 | 115 of 1,192 | 25 | $0.004 |
| Sonnet, by hand-off | 69 | 1 | 48 of 976 | 26 | $0.035 |
| Sonnet, form enforced | 74 | 0 | 46 of 967 | 27 | $0.047 |
| Opus, by hand-off | 73 | 0 | 60 of 1,091 | 28 | $0.069 |
| Opus, form enforced | 74 | 0 | 56 of 1,076 | 28 | $0.076 |

- **The rule for a recommendation** was fixed before the runs: the cheapest model whose rate of fully right answers is within 10 points of the best (or one answer, where there are few), with no more wrong verdicts and made-up sources than the best.
- **What the rule gives.** Sonnet for asking, importing a level and drafting a decision; Opus for checking decisions and for the four cases of the talk; Haiku for `resolve-imports` and `propose-ratings`. For five tasks the two ways of asking give different models: `antipattern-review`, `explain`, `describe-to-model`, `draft-summary` and `propose-key-code`. "Held back or not verified" counts statements, and for imports also the proposed parts and lines whose evidence dp could not verify, which are most of it. In `challenge` two answers were fully right at the effort "medium", both Haiku's. For `digest-summary`, `help` and `suggest-labels` no answer was, so the rule says nothing there.
- **Where the table in the user guide departs from the rule.** The two readers gave Haiku the lowest marks in 96 of 102 comparisons ("is it right": 3.4 of 5, Sonnet 4.7, Opus 4.6). So the table names Sonnet, not Haiku, where the cases do not tell the models apart, and Opus for proposed stars. It names "Sonnet or Opus" for a talk, because in whole talks the readers saw the two level, at about half the price for Sonnet. These choices were made after the figures were known.
- **What the comparison found in dp.** `suggest-labels` sends no code, so no model can give a good reason (A45). A round that only sums up the lines of a system gives them no IDs, and Sonnet then made some up (A46).

### The reviews

1. **Before the build:** `architect-reviewer` and `security-auditor` read the design. The owner approved the plan with their points worked in.
2. **Security review** (`security-auditor`): no high or medium finding, four low ones, all fixed. Two are named above (6 and 20). The others: "Start again" left the written prompt in the hand-off folder, and the ID of a part stood unquoted in a block of dp's own.
3. **Tests from the promises** (`test-automator`): one bug, fixed (21 above).
4. **Speed** (`performance-engineer`): three places whose time grew with the square of the size, all fixed, and the review's own (22 above).
5. **Accessibility** (`accessibility-tester`): seven findings and some small ones, fixed, most of them about focus that was lost and names that did not say which question they belonged to. One needed the server: "Not done with this part yet" did nothing when every question had an answer.
6. **The page** (`code-reviewer`): 6 medium and 13 low findings, fixed. The worst: an answer that somebody had typed was lost without a word when the same question had been answered in another tab.
7. **The server** (`code-reviewer`): two medium findings and six low ones, fixed. The worst: after the fix of 21, a word such as ".NET" counted as a closed file.
8. **Last code review** (`/code-review`, high): three important findings, all fixed, with tests. A sentence made from a digest was told again after code had been closed; an answer that dp had refused stood in the way of a new one; and **Skip** dropped a typed answer without asking.
9. **Last security review** (`security-auditor`, on the whole branch): no high or medium finding, one low one, fixed. A file that BMO had named by its base name alone was still named in later rounds after it was closed.
10. **A look at the fixes of the last code review** (`code-reviewer`): three smaller findings, all fixed, with tests. With sign-in on, a whole answer that only lacked its tag was thrown away with the unusable ones; after a refused answer **Test** gave a wrong reason; and a question without a cite could still come from a digest.
11. **A check of this file and of those fixes** (`code-reviewer`): five sentences here and in the user guide were not exact, and two rare gaps in the last fixes, all corrected, the gaps with tests. A closed file with a long dash in its name was no longer recognised in a text, and a file whose path dp had masked was still named by its base name.

## Differences from the wave file

1. **A talk is private,** in the store of the BMO chat, not in a committed `architecture/import/conversation.json` (the owner's answer below).
2. **So dp does not tick the checklist item by itself.** The checklist belongs to the project, a talk to one person. The page offers it.
3. **One pull request, not two.** 20b was small once 20a stood, and one round of reviews saw both.
4. **No round of the kind "follow up"** (the wave file has it as optional). **Check decisions** (Wave 11) asks the same of any part.
5. **A statement of BMO's cannot be saved as a note.** It can be kept for later rounds. Otherwise a sentence that nobody checked would count as the project's own.
6. **A round is not split** when its material does not fit. What is left out is listed, and the parts in it have, or can get, rounds of their own. A round that cannot fit at all is refused in words.
7. **"Turn into model changes" uses the task `describe-to-model`,** not an import of its own.
8. **The answers to the guided import's questions are not in a round,** and the preview says so. What people wrote there in general is, with the files they named.
9. **A file from this computer cannot be added to a round.**
10. **`POST /api/notes` is new.** Changing a note replaced all of it, so two people who saved an answer at the same time would have lost one.
11. **The comparison of three models** was not in the wave file. The owner asked for it. Naming the models departs from earlier review files, by the owner's answer below.
12. **A question that the last scan already answers is not left out.** dp leaves out repeats and the questions over the cap. The prompt tells BMO to ask only what a person can know.
13. **Stop and ask if:** none fired.

## Limits and not verified

### The talk

1. **A secret written as a plain word is not recognised.** A typed answer that looks like a key or a password is refused, as everywhere in dp.
2. **The file is sealed, not encrypted.** Whoever can read the project's files as the account dp runs under can read it. The docs say so; the page says only that it is kept on this computer.
3. **While a prompt waits for your own agent,** what was said lies in BMO's hand-off folder. With `keepPrompts` on, the prompts, with the answers in them, are also in `.dp/bmo/runs/`.
4. **A note made from an answer can quote BMO's question.** It says "BMO asked (not checked)", and from then on it is a note like any other, which BMO can cite.
5. **A round about a container** has the system around it in its prompt, not the text of its components' code beyond what fits.
6. **A round whose questions were all held back** shows as done.
7. **What counts as "about a closed file":** a path in the text, a cited file, or a file name that only one file of the prompt had. A sentence with none of these is told again. One that cites a digest, or cites nothing in a round that had digests, is not told again as soon as anything is closed or opened for BMO, also when it is about other code.
8. **The plan looks for code that no part has.** That is slow on a very large model when many containers share a folder that no component names (`src/import/unmappedCode.ts`, older than this wave).

### The comparison

9. **Few runs.** Eleven of the 15 older tasks have two or three cases, so 6 or 9 answers for each model. A difference of one or two there means nothing.
10. **No model ever got 13 of the 51 cases fully right,** most of them because of one expected word or one line of a digest. They lower all three alike.
11. **Judges and judged come from one maker,** and one agent of the same maker wrote the cases of the talk, before the runs. The Opus judge marked Opus a little above Sonnet (4.8 to 4.4 of 5); the Sonnet judge marked both the same (4.5).
12. **The person in the whole talks was scripted.** How it feels to be asked by each model, nobody tried.
13. **dp's default for the Claude API** is still `claude-opus-5-5`. The comparison did not go through the API, so it is no reason to change the default yet.

**Not tried:** a real screen reader, forced colours, Firefox and Safari for the new page, Linux by hand, a talk over the Claude API or OpenAI, a talk on a project of thousands of files in the running app, and two people who use the hand-off folder at the same moment.

The rows for the [manual test plan](../manual-test-plan.md) are there: MT-DRAFT-759 to 787.

## Notes for the release entry

- **Added:** Talk it through: BMO goes through your system with you, one part at a time, says what it sees and asks what the code cannot say. Your answers go into its later questions. Only you see the talk.
- **Added:** an answer can become a note, a proposed decision, a description to make a draft from, or a task on the checklist, when you press for it.
- **Added:** `dp bmo run talk`: one round in the terminal.
- **Added:** the user guide says which of three Claude models did best for which BMO task.
- **Fixed:** after a change of roles, an answer of BMO about parts that a role cannot see could be shown to it.
- **Fixed:** a dot folder that a project stopped reading was still named in BMO's prompts.
- **Fixed:** a review by BMO of a large part was slow to prepare.

## Questions

**None is open.** Four questions were asked before the build, on December 27, 2026. The questions and the answers as given:

- **Question:** "Wave 20 ("Talk it through": BMO goes through the system with you in rounds, says what it sees and asks questions). Who should see such a conversation, and what goes into git?"
  - "Shared, your answers in git (Recommended)": "One conversation per project. Answers (with who gave them) and the statements somebody kept are saved in architecture/import/conversation.json and committed, as with the guided import. BMO's raw replies stay on this computer, outside git."
  - "Private per person": "Like the BMO chat: only you see your conversation, sealed on this computer. Colleagues see nothing until you save something as a note, decision or draft, and may answer the same questions again."
  - "Shared, BMO's replies in git too": "Everyone with a clone sees the whole conversation, also what BMO said and nobody checked. The most complete record, but unverified text ends up in git history."
  - **Answer:** "Private per person"
- **Question:** "What should come out of the comparison of Haiku 5.5, Sonnet 5.6 and Opus 5.6 for BMO's tasks?"
  - "Report + guidance in dp (Recommended)": "A report page for you with all figures, and a short dated table in the user guide, "Which model for which BMO task", that names the three models. This departs from the earlier wave reviews, which kept model names out of the repository. No new setting."
  - "Also a model per task in dp": "The same, plus a new BMO setting: a team picks a model for each kind of task, for example a small one for labels and a large one for reviews. More to build and test in this wave (settings, preview hash, cost, page)."
  - "Report for you only": "The figures and advice go on a private page. The repository says only "three hosted models of different sizes", as in earlier waves."
  - **Answer:** "Report + guidance in dp (Recommended)"
- **Question:** "How much of your Claude subscription may the model tests use? Building the wave with agents uses the same 5-hour limit."
  - "Paced over several windows (Recommended)": "Every case once per model (about 165 runs plus the new Wave 20 cases), then repeats only where the models differ. I stop at about 70% of a 5-hour window, save the state and go on after the reset."
  - "One window at most": "About 20 chosen cases per model, once each, and one full conversation per model. Quick, but one run per case can mislead, because answers vary."
  - "Everything three times": "About 500 runs. The most reliable figures, but likely several full windows, during which you have little left for other work."
  - **Answer:** "Everything three times"
- **Question:** "How many questions may BMO ask you in one round? The number grows with the size and tangle of the part, and "More questions" always raises it."
  - "3 to 8 per round (Recommended)": "A small, clean part gets 3; a large or tangled one up to 8. "More questions" adds 4 at a time, up to 16. Rounds stay short enough to finish."
  - "5 to 12 per round": "More context from you in fewer rounds, in line with your earlier remark that more questions are better than fewer. Longer rounds, and weaker models may fill the list with thin questions."
  - "1 to 5 per round": "Only the most important questions. Quick to answer, but you press "More questions" often in a tangled system."
  - **Answer:** "3 to 8 per round (Recommended)"

The wave file has no section "Questions, options and answers".

## Feedback

_(empty: for the owner)_
