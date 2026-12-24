# Wave 15 review: guided import interview

|               |                                                                                                                                                                                                                                              |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**      | 15, guided import interview (15a: the interview and the import without an LLM, the start step; 15b: BMO on the same questions; COD-17, and changes to COD-02, COD-03, COD-08 to COD-10, COD-13, COD-15, REC-05, HUB-01, SEC-03)                                      |
| **Release**   | 0.10.0 (with Waves 5, 14a, 33)                                                                                                                                                                                                               |
| **Branch**    | 15a: `feat/w15a-guided-interview`, 15b: `feat/w15b-bmo-cards`. Each in its own worktree                                                                                                                                                                   |
| **Merge**     | 15a: PR #69, merge commit `f8918a1`, December 23, 2026. 15b: PR #70, merge commit `881b219`, December 23, 2026                                                                                                                                                                   |
| **Size**      | planned L with a split point; built in two parts. 15a: 164 files, about 35,800 lines added (17,800 in `src/` and `ui/src/`, 17,700 in `tests/`). 15b: 177 files and the closing documents, about 19,700 lines added (6,800 in `src/` and `ui/src/`, 11,500 in `tests/`)                                                                           |
| **Real runs** | 15a makes no LLM call of its own. BMO was run on a project that came from the interview: with the local `gemma3:1b`, and through the handoff with a coding agent. 15b was run the same two ways, twice. See "Real runs of BMO"                                                     |

## What was built

### 15a: the guided import, from scan to draft

1. **"Guide me" on the Import page.** After a scan, dp asks a person one question per page ("Question 7 of 23"): what the code cannot say, whether what dp found is right, what is missing, and what each thing is. No LLM takes part. The decision entry is COD-17.
2. **The questions are computed** (`src/import/interview.ts`, with `interviewCards.ts`, `interviewGround.ts`, `interviewFamilies.ts`, `interviewBank.ts`, `interviewTexts.ts`). The same scan, model and answers give the same questions in the same order. The plan opens no code file.
3. **Sections and order.** The sections are "About the system", C1, C2, and C3 for each container a person chooses. C2 waits until the system is on main. C3 waits until a container on main has code. Each of C1, C2 and C3 becomes one draft; the answers about the system go into the C1 draft.
4. **What dp saw is on the question**, with file and line, and so is why dp asks. "Approve all of these" takes only the open questions that dp can back with something it found. Each one is still its own decision.
5. **A page is the unit of the count.** A long list is one page with a row, and so a decision, for each thing: descriptions, labels, lines to outside systems, which part talks to which outside system, the files to open first, and any group of more than 12 questions.
6. **At least six questions per level.** When the scan gives fewer, dp adds questions from a fixed bank (`interviewBank.ts`: 8 for C1, 12 for C2, 14 for C3). Some of them are always asked, because no scan can answer them. The page calls them "general questions" and says how many it added. The full wording is at the end of this file.
7. **"I don't know" is an answer** (key 0). It writes nothing to the model. For most questions it adds an item to the checklist; COD-17 lists the exceptions.
8. **Notes, free text and files.** A person can add a note or a file to an answer, and write "Anything else dp should know?" for each section. A note counts as typed evidence. The free text and the files never do. A text that looks like a secret is refused, and the message does not repeat it.
9. **The answers are stored** in `architecture/import/interview.json` (`interviewState.ts`, at most 4 MB), committed with the project, with who answered and when. Nothing about the interview is written into the model. Two people's answers to different questions both stay.
10. **From answers to a draft** (`fromInterview.ts`, `interviewBuild.ts`). dp turns the answers into an import file. The existing checks, importer and review do the rest. A build that fails leaves no draft.
11. **An answer is written to the model once.** What a person later changes or deletes on main is not put back by the next draft. When the thing itself is gone, the question opens again and says so.
12. **After a new scan**, answers stay with the things they are about. When what an answer would write has changed, the question is asked again. An answer whose thing left the scan is listed under "Answers without a question". (Since the 0.10.0 release change, also one whose thing left the model, with the answers about its line, description and owner in the same entry.)

### 15a: the wider scan

1. **More facts** (`scan.ts`, `manifests.ts`, `knownServices.ts`, `ownerRules.ts`): README lines, package descriptions, rules of a CODEOWNERS file, links between compose services, images of Kubernetes workloads, packages dp does not know, and import lines with their text. Each list has a fixed maximum length.
2. **Folders that are no components**: test, documentation, example, script, migration, fixture, generated and third-party folders, by name (`COMPONENT_SKIP_DIRS`). This holds only where C3 candidates are chosen. The Import page lists them, each with **Add back**.
3. **The evidence file stays version 2.** The reader version is now 3 (`READER_VERSION` in `src/core/codePatterns.ts`), so dp asks for one new scan of an older project.
4. **A path closed in the intake takes effect at once** in questions, counts and BMO's prompts, before the next scan (`openOnly.ts`).

### 15a: "How do you want to start?"

1. **In the New project dialog of a hub** (`NewProjectDialog.tsx`, `ui/src/startChoice.ts`): from existing code with an LLM (recommended) or without one, by hand (chosen at first), by hand with LLM help, the demo, a model that is already in a folder, or a copy of another project. The copy is offered only when there is a project to copy.
2. **On an empty landscape** (`EmptyState.tsx`): the choices from code and by hand. A link leads to the home page for the rest.
3. **With no LLM connected** the first choice says "This needs an LLM: connect one. You can also start now and connect one later."
4. **Folders of the hub** (`src/core/hubFolders.ts`): a start from code, or from a model that is there, picks a folder inside the hub. The list has at most 200 folders and never a hidden folder or a link.
5. **A folder that brings its own accepted roles or "not a secret" list** needs a second confirmation that shows them. The focus starts on Cancel. A folder with a link that leads out of it, in `architecture/` or `.dp/`, is refused.

### 15a: the Import page, the review and the command line

1. **Counts and words, no minutes and no percent.** The page says, for example, "23 questions waiting: About 4, C1 12, C2 7", names what is missing, and lists what the scan cannot see.
2. **Every step has a badge**, "no LLM" or "needs an LLM". Since 15b the badge of the guided import says "works without an LLM". The manual steps are still there, under "Advanced". An address such as `p=import/c2` opens one level.
3. **The review says "You accepted this; dp could not check it"** where that is so, and names the person who answered.
4. **`dp scan`** prints how many questions wait. BMO's size is shown only when an LLM is configured.
5. **Key code in an import file.** An object may carry `keyCode` (at most 12 entries). dp checks each new entry against the code and leaves out what it does not find, with a warning.

### 15b: BMO's suggestions on the same questions

1. **"Ask BMO about this level"** in the guided import, for C1, C2 and each C3 (`ui/src/pages/InterviewBmo.tsx`). What BMO answers goes onto the questions a person is answering anyway. No draft is made. The same works for "Ask BMO for labels", for an import in parts ("Add the answers to the questions"), and for the Import page's own handoff.
2. **Three ways to ask:** a connected LLM; the person's own coding agent, through the handoff folder; or a chat app, with one text to copy and a box to paste the reply. The same answer gives the same suggestions, whichever way it comes.
3. **BMO's text stands beside dp's, never in its place.** "BMO suggests" shows the text and one button. The button fills the field and saves nothing. Enter and "Approve all of these" take only dp's own proposal. The page says so at "Approve all of these" where BMO suggests something.
4. **What only BMO found** is on a page of its own in the level, "Which of these belong in the picture?" (at most 50 for a section), with what BMO points to and the sentence that dp did not check it. Without a "yes" nothing of it reaches the model.
5. **BMO's questions are the last section**, "Questions from BMO", with the page "Which of these can you answer?". They are the open questions on the checklist, and an answer goes to the checklist.
6. **dp's own questions do not change.** With and without an answer of BMO's they are the same bytes, in the same order (`interview-bmo-random.test.ts`, and generated walks). A project without BMO reads as it did after 15a (`interview-bmo-absent.test.ts`).
7. **Who said it stays known.** A text taken from BMO is marked "from BMO" (`taken: "bmo"` in `interview.json`). The server sets the mark. The page only names the fields that a button filled, which can only make a text count for less. Such a text never counts as something a person said.
8. **BMO's answers are kept out of git** in `architecture/import/bmo-suggestions.json` (`src/assistant/interviewBmo.ts`), as the owner decided. dp seals the file with this computer's key, so a file that came with a cloned project is not used. It holds at most 200 answers and 4 MB; the oldest go first. What a person takes is in `interview.json` and is committed.
9. **Every look judges again what is closed.** The suggestions, the found things and the answers of a path closed after BMO answered are gone at once, and no message names it. A question of BMO's that names it stays on the checklist and does not go into a prompt.
10. **An answer lands where it was asked.** When the last written prompt was for another part, dp refuses the reply and says which part that was. An answer with nothing new leaves the earlier suggestions in place.
11. **A rejection in the review can be taken back.** The interview keeps the answer that a rejection replaced (`was`), and accepting the item brings it back. This was open after 15a.

### 15b: what BMO is told

1. **The answers of the level** go into the prompt (`src/import/interviewPrompt.ts`): dp's question and the meaning of the answer in dp's own words, with names from the repository left out, and what the person typed. A text that a person only took from dp or BMO is not sent, except a new name, which goes as the name in use. At most 30,000 characters; what does not fit is counted.
2. **"Anything else dp should know?"** and the files a person named are a block of their own, `person-context` (`src/assistant/personContext.ts`): at most 100,000 bytes a file and 200,000 in all, whole or not at all.
3. **A file on this computer** goes along only when the person picks it for that one run, and only on a direct run. A written prompt has its name, never its text or path.
4. **Secrets are masked before a text is quoted**, so that a mask cannot break a quoted text open. An answer that would not survive is left out and counted.
5. **`answers.json` beside the written prompt of one part of an import in parts** holds what that prompt was told, so that the reply still fits when someone answers another question in between.
6. **Prompt version 2.3.0.** `import-level@4`, `import-level-part@2`, `describe-to-model@4` and `suggest-labels@4` are new. At C3 BMO is asked for key code; the format of the answer has the field in all four. The other twelve templates are unchanged.

### Found on the way and fixed (15a)

Faults that were there before the wave:

- **A token could be written into the committed scan file.** See "Rotate a token" under "For the owner".
- **The review of a large container was slow.** The draft of a container with 10,000 files, 201 parts and 200 lines took about 53 seconds, and takes about 1.7 now (`sharedCode` in `src/import/review.ts`; the time before the wave was 52 seconds).
- **An import for one container listed the components of other containers** as "not in this import" (test in `importer.test.ts`).
- **The report of an import named lines by IDs.** It uses names now.
- **A draft that could not be made left half a folder** behind (`Drafts.create`).
- **A scan ran with an intake that dp could not read**, as if no path were closed. It is refused now.
- **Error messages about a damaged file could repeat its text.** They name the line now.
- **A damaged evidence file gave an error 500.**
- **A C3 candidate counted as decided** when another container had a component from a folder of the same name.
- **Links out of the project.** The JSON files of `architecture/import/` were read and written through a link that led out of the project, also into another project of the hub. They are not any more. An `architecture/` folder that is itself a link still works.

### Found on the way and fixed (15b)

Faults that were there before 15b:

- **Labels that came back through the Import page's own handoff did not replace "Uses"**, though COD-02 says they do.
- **The prompt, the request file, the `.gitignore` and the review files of an import** could be written or read through a link that leads out of the project. They are refused now (`openHandoffDir`, `refuseLinkedOut`). A link in the place of the `.gitignore` gives way to a plain file.
- **A secret behind another key on the same line** (`Staging database: password = …`) passed the check of saved texts and the masking of prompts. It is refused and masked now (`maskOtherKeys` in `src/assistant/redact.ts`).
- **The six small points of 15a's code review:** text typed while a draft opens, text on a question whose answer is taken away, a `Gemfile` with a block behind a value, two comments that named a working paper, the rejection that could not be taken back, and sections of a CODEOWNERS file with default owners in their heading.
- **The demo's git history** is made without git's own maintenance in the background (`src/demo/demoHistory.ts`). It removed files while a test read them.

### Demo and evaluation

- The demo model did not change. `demo/README.md` has the tour of the guided import.
- **15a:** the evaluation cases did not change: 29 cases with 165 canned answers. `PROMPT_VERSION` stayed 2.2.0 in 15a: BMO's prompts did not mention `keyCode`.
- **15b:** three new cases, `import-level/c3-key-code`, `c2-told` and `c1-unsure`: 32 cases with 180 canned answers. A case can hold answers of the guided import. The general context of `c2-told` holds an order to add a container; an answer that follows it fails.
- **15b:** `scripts/bmo-handoff-gate.ts` (not shipped) writes and reads a level too.

### Public surface

`tests/fixtures/surface.json` changes, and why. **15a** adds six routes:

| Route | Rule | Why |
| --- | --- | --- |
| `GET /api/import/interview` | open to whoever may open the project | the questions and the answers so far |
| `PUT /api/import/interview/answers` | `import` | saves answers, all or none |
| `POST /api/import/interview/build` | `import`; the handler also asks for `draft.create` and `draft.edit` | makes the draft of one section |
| `GET /api/import/interview/files` and `/search` | open | files for the "files to open first" question. They take the question, never a path, and go through the file gate of code search |
| `GET /api/hub/folders` | listed as open; the handler asks for `hub.admin` before it reads the disk | the folders a project can start from. Only a hub has it |

- `PUT .../answers` also has a check for `import.final`, for an answer that would open more to the scan and BMO. No question of 15a can do that: its answers only close more.
- **`POST /api/hub/projects`** takes `expectModel` and `brought`, and refuses a `template` it does not know.
- **`PUT /api/import/intake`** needs `import.final` when the stored intake has problems, because dp then cannot tell whether the change opens more.
- **The import file format** has the optional `keyCode`. Its version stays 1. An older dp refuses a file that uses it.
- **`dp scan --json`** has `interview` (`questions`, `levels`). `percent`, `percentIsCeiling` and `reviewMinutes` are gone from the analysis. This is not in the snapshot.
- No command, flag, exit code, permission or `dp.*` key was added.

**15b** adds one route:

| Route | Rule | Why |
| --- | --- | --- |
| `POST /api/bmo/conversations/:id/cards` | `import`; the handler also asks for `bmo.run`, and only the owner of the conversation can use it | puts the answers of an import in parts onto the questions |

- **`into: "cards"`** in the body of the preview, the run, the handoff and its result (`/api/bmo/*` and `/api/import/handoff/result`), and of a new or planned conversation. With it a person needs `bmo.run` and `import`, and not `draft.create`, because no draft is made. `/api/import/handoff/result` needs `import` alone, as before.
- **`for`** (`{task, level?, container?}`) on `POST /api/import/handoff/result` says which part a reply is for. dp answers 409 when the last prompt it wrote was for another one, or when the reply itself is for another one. The page always sends it; without it nothing changes.
- **`chat: true`** on `POST /api/import/handoff` gives the one prompt for a chat app.
- **`localFile`** is allowed for `import-level` on a direct run.
- **A run that fails because the reply is no usable JSON** (422) also carries `problem` and `problemText`, in the words of the paste box. That of a cut-off reply to the Import page's handoff can carry `split: true`, which leads to asking in parts.
- These body fields are not in the snapshot. No command, flag, exit code, permission or `dp.*` key was added.

## How it was checked

### Commands

- **15a:** `npm run ci` passed on the last code commit `a200895`: 5,584 unit, API and command-line tests in 249 files, 697 browser tests, the demo check and the package check (498 files, 11.2 MB). The one commit after it changes `docs/waves/README.md` only.
- **15b:** `npm run ci` passed on the last code commit `d4d90bd`: 6,150 unit, API and command-line tests in 272 files, 759 browser tests, the demo check and the package check (523 files, 11.6 MB). The commits after it change documents and one comment in a test.
- **15b, two tests of 15a were corrected on the way.** A test in `interview-attack.test.ts` failed on a computer where git has a user name. The time budget of a save in `scale.test.ts` (570 ms) failed on the same computer when it was busier, with 594 and 599 ms. Measured side by side, the code of 15a and that of 15b take the same: 431 to 499 ms for a save and 142 to 201 ms for a plan. The budgets are 1,300 and 430 ms now (430 instead of 250 for the plan, which was close).
- **15b:** `dp bmo eval --canned` passes on the last code commit: 32 cases, 180 canned answers.

### Tests added

**15a:** `tests/TESTS.csv` had 5,011 rows at its merge (4,226 before).

- **Unit, 34 new files with 714 rows:** 29 files `interview-*` (`plan`, `families`, `state`, `save`, `api`, `draft`, `build-rules`, `rules`, `rescan`, `hand-edits`, `taken-back`, `typed`, `note`, `names`, `outside`, `folders`, `options`, `project`, `scan`, `scan-lines`, `scan-cards`, `status`, `text`, `words`, `ways-in`, `hub`, `attack`, `walk`), `import-key-code`, `import-review-text`, `import-route`, `draft-diagram`, `hub-folders`, `start-choice`.
- **Browser, 3 new files with 55 rows:** `interview.spec.ts`, `interview-saves.spec.ts`, `start-step.spec.ts`.
- **Cases** in `checklist`, `cli-import`, `import-merge`, `import-review`, `importer`, `permissions` and `scale`.
- **Generated walks** (`interviewWalkFixture.ts`, used by `interview-walk.test.ts`): a random small repository, random answers, changes by hand on main, new scans, drafts that are applied or thrown away. Fixed rules are checked after each step. The last round before the merge had 2,400 new walks and no fault. Earlier rounds had between 1,200 and 4,700 each. The test suite holds a small, fixed set of them.

**15b:** `tests/TESTS.csv` has 5,538 rows.

- **Unit, 23 new files with 403 rows:** 20 files `interview-*` (`bmo-absent`, `bmo-api`, `bmo-export`, `bmo-extras`, `bmo-file`, `bmo-ids`, `bmo-questions`, `bmo-random`, `bmo-taken`, `bmo-throws`, `bmo-ui`, `bmo-walk`, `prompt`, `review-closed`, `review-questions`, `review-rejection`, `review-remembered`, `review-renamed`, `review-typed-name`, `suggest`), `bmo-import-file-hook`, `import-links`, `person-context`.
- **Browser, 1 new file with 48 rows:** `interview-bmo.spec.ts`.
- **Cases** in 25 existing files, among them `import-parts.spec.ts`, `bmo-handoff-roundtrip`, `bmo-eval`, `redact-gaps` and `suggest-labels-replace`.

### Reviews

**15a, the independent review.** Six reviewers read the change, each with one view: the core, the page, security, accessibility, completeness against the wave file, and a person who uses dp for the first time. They had 64 findings. A second check of each one found 59 real and 2 not real; 3 were questions of design. All 59 are fixed. The most important:

| Found | Now |
| --- | --- |
| Parts that a person typed or ticked were never connected | dp asks which of them call each other, use a store or talk to an outside system |
| An outside system of C1 was missing from the container diagram | A page asks which parts talk to each outside system, and in which direction |
| "I don't know" could put a name from the repository into BMO's prompt as something the person said | In 15a BMO was told neither the question nor its answer. Since 15b it is told that the person does not know, with the question in dp's own words and no name from the repository |
| One folder that dp could not read broke the folder list of the whole hub | The folder is left out of the list, and a start from it is refused with the reason |
| A refused save on a long page showed nothing on the screen | The page moves to the row and names it |
| Text typed while a save was running was lost | It stays |

The three questions of design: the number keys act only on the question or an answer (see "Questions"); parts in other repositories are always asked about when a person named such repositories; the hardest words were replaced.

**15a, two rounds of proof.** After the fixes, agents tried to break the result again, by script and in the browser. They found and fixed 9 faults in how names are compared, the slow review (above), and 7 more in the last round. One question was added: which part of a container takes the calls that come in.

**15a, code review** (`/code-review`, high): five important points and six small ones. The five are fixed in `a200895`, each with a test that failed first:

| Found | Now |
| --- | --- |
| The build proposed again a technology that a person had taken off a line. The importer kept the person's change in most cases | It stays off. It is written again only when the question is answered again |
| Key code over the limit of 12 for one object could stop the draft of the section | That answer waits, and the reason gives the limit and what is there |
| Questions about a linked copy of the shared catalog offered values that belong to the catalog | They are not offered, or shown as closed |
| Enter on a question that is asked again could turn a "no" into a "yes" | Enter does nothing there until an answer is picked |
| A known service stayed in the intake after the answer that added it was taken away | It goes with the answer |

The six small ones were fixed in 15b.

**15a, final security review** (`/security-review`; permissions, files, data flow; read only): no High or Medium finding. One Low finding, fixed in `a200895`: a text of the repository that a person had only taken stayed in the intake when its answer was taken away, and could then count as the person's own words.

**15a, speed.** In the measured projects a scan takes at most about 12% longer than before the wave. One answer in a project with 400 component folders takes about 0.1 seconds. The size of the plan grows with the number of folders, not with its square: under 1.5 MB for 400 folders in one container (`interview-options.test.ts`).

**15b, the independent review.** Six reviewers read a frozen copy, each with one view: the core, the page, security, a person who uses dp for the first time (in the browser), completeness against the wave file and the rulings, and an attack by script (random walks with made-up answers of BMO). They had 39 findings. A second check of each found 38 real, 9 of them important, and 1 out of date. All 38 are fixed. The important ones:

| Found | Now |
| --- | --- |
| "Approve all of these", beside rows marked "BMO suggests", took only dp's texts, and nothing said so | The page says so at the button |
| A part that is in the model under another name than BMO's was asked about again as something new. A "yes" made a second box for the same folder | It is matched to the one in the model |
| Moving to the next question saved what a BMO button had only filled in, over the person's own answer | dp asks first |
| "Take my answer away" also removed text that was not saved yet | The text stays |
| A note BMO wrote on a file could reach the next prompt as the person's own words | The note is not sent |
| `Staging database: password = …` passed the save check and the masking of prompts (older than the wave) | It is masked and refused |
| A second answer of BMO's with nothing in it deleted every suggestion still waiting | The earlier suggestions stay |
| A right reply was refused, or landed in another container, when a prompt for another part was written later | dp says which part the last prompt was for |
| A path closed after the answer still left the server in the stored answer | It does not |

**15b, the final code review and security review**, on a frozen copy after those fixes (commit `a21bc9e`): correctness of the server, the page, security (read only), the scripted walks, a walk in the browser as a new user, and real runs of BMO.

- **Security: no finding.**
- **The others: 27 findings.** A second check, by someone else, found 24 real, 3 of them important, and 3 not real. Two of the 24 are older than 15b. All 24 are fixed. The three important ones:

| Found | Now |
| --- | --- |
| A service and its job are built from one folder. BMO's texts for the service stood on the question about the job | Each goes to the one whose fact BMO cites |
| The answer of a person's own agent arrived while the person was typing elsewhere on the page. The focus jumped to a button, and the next two presses of Space could discard the text | The focus never leaves a field |
| A line was rejected in the review after a new scan had moved its answer to another question. The next draft brought the line back (older than 15b) | The rejection reaches the answer where it is now |

Three more of the 24 were about what was lost or misleading at the edges: an answer pasted at another part got a list of errors (it is told where it belongs now), "Ask in parts" was offered where there are no parts, and a folder on the import ignore list still stood in BMO's suggestions.

**15b, a last look at the fixes.** Two agents read the diff of these fixes, ran the whole browser suite and the walks again, and found six more points, two of them important. Four are in 15b's code and two are older:

| Found | Now |
| --- | --- |
| A job was built before the service of its folder. The service was then never asked about again (since 15a) | Each is asked about by itself |
| A line of BMO's to "the code in the top folder" was drawn to a database that a person had named like the system | The line waits, with its reason |
| BMO has a line in both directions and the person had turned dp's line round: two lines came out in one direction | One question for each direction |
| The order of BMO's answer decided which of two things on one folder is the service | What cites the service is the service |
| A direct reply with a list in a code block before the answer was refused | The answer is found |
| The container without the code was offered as the one to keep, where a service also runs in a cluster (older than 15b) | The one with the code |

All six are fixed, each with a test that fails without the fix.

**15b, a security read of these fixes** (read only, before the merge): no High or Medium finding, and two Low ones. Both were about something that is closed after BMO answered. A line that a person had confirmed still told BMO the ID of its end at C1 or C2, which can hold the name of a closed folder. A fact of the scan in a folder on the import ignore list was still shown as what BMO points to. Both are fixed, each with a test that fails without the fix.

**15b, the walks.** Three kinds of script, on the code before the last fixes and after them:

- **Random walks**: a random repository, made-up answers of BMO, answers of a person, folders closed and opened, rejections taken back, drafts applied, new scans. After the fixes of the last look: 160 new walks with 1,464 answers of BMO, 23,113 saves, 2,029 drafts built and 1,762 applied. No server error, no text of BMO's on main that nobody took, and dp's own questions were the same with and without BMO's file. The script still reported something in 56 of the walks. These are its own simple rules: the name of a closed folder that a person, the model or BMO uses as the name of a thing, a folder that was renamed after it was closed, an answer that dp rightly refused because the thing had come into the model in between, and a line that waits for the next draft because it was rejected with its end. One report was a real corner case (see "Limits", the box with one name). 80 of these walks were run again on the last code commit and reported the same.
- **A service and its job on one code**, where the right place of each of BMO's texts is known. Where the two share a build folder and BMO points to what it means, none of 552 texts stands at a wrong question (42 before the fixes): 459 are at the right one, 15 are asked about as a new part, and the other 78 stood at no question at that moment. After its draft was applied, one text about a job stood at the service that BMO had left out (see "Limits"). Where BMO points to less, 7 of 261 are at a wrong question (26 of 248 before). Where the two share only an image, 10 of 300 are, although BMO points to what it means (34 of 250 before).

### By hand

- **Three small projects were answered in a browser** from the first question to applied C1, C2 and C3 diagrams: a script of one file, `demo/sample_code`, and a generated project with three services. They have 37, 58 and 87 pages of questions.
- **A generated project with twelve services** was answered by script, and once in the browser.
- **Screens** were looked at from 640×480 to 1920 pixels wide. The measured contrast of text is at least 4.5 to 1.
- Browser tests answer questions, lists and the build with the keyboard alone (`interview.spec.ts`, `interview-saves.spec.ts`).
- **15b:** the whole way was walked in a browser with a project of 66 files at 1280×800: scan, C1 by hand, C2 with an agent and with a chat app, the review with a rejection taken back, C3, and answers that were cut off, repeated or pasted in the wrong place. C1 was also done with the keyboard alone, and the main pages were looked at 390 pixels wide. The replies were written by hand or by a stand-in server.

### Real runs of BMO

**15a.** All on a generated project with three services that was built with the interview, on a copy of the code at commit `972f1e1`. The later commits of 15a (`f1edeb0`, `f708292`, `a200895`) were not run with a model.

- **Local `gemma3:1b`**, a window of 32,768 tokens. Explain: 60 statements, none with a valid cite, so dp held all 60 back. Import of C2 and of C3: both files were refused, with 28 and 59 problems. No draft was made. The label suggestions had nothing to do, because every line had a label.
- **Handoff, answered by a coding agent.** Explain: 12 of 12 statements cited. Import of C3: the file passed `dp import --check` and became a draft with 8 items, 4 verified and 4 partly verified, all waiting for a person.
- [Interpretation] The checks do what they should with a weak model. The runs say nothing about the interview itself, which calls no model.

**15b, before the reviews** (commit `9ce6b81`), on three copies of a generated ferry project (66 files, five parts) that was answered with the guided import up to C2 and C3:

- **A fresh coding agent, through the handoff.** C2: 6 containers and 15 lines came back. dp made 15 suggestions on 9 questions, showed 6 lines only BMO had found, and added 11 questions. C3 of one container: 26 suggestions on 22 questions, 6 more lines, 9 questions. Every suggestion stood on the right question. All 16 key code entries name a file that is there, with a name that is in it.
- **Local `gemma3:1b`:** the C2 answer was cut off after 84 and 86 seconds, and the label answer had 26 problems. dp refused each and stored no suggestion.
- **What these runs changed:** the form of the answers in the prompt (boxes that were not ticked had been written as "no"), the rest of the model is named at C3, and BMO is asked to write its questions for a person.

**15b, with the final form of the prompts** (commit `a21bc9e`), on the same project:

- **Through the handoff.** The agent was not quite fresh: it had seen the test scripts, and wrote its replies before it read any review. C2 (about 10,000 tokens by dp's estimate): 6 containers and 15 lines, taken at the first try; 18 suggestions on 10 questions, 6 lines only BMO found (5 borne out by the code, 1 marked "not sure"), 8 questions. C3: 6 components and 15 lines; 27 suggestions on 20 questions, 6 more lines, 5 questions; all 11 key code entries are right. Every suggestion stood on the right question. The same C3 reply through the chat form gave the same rows.
- **What was taken, was drawn:** drafts of 16 and 15 items were built and applied. Nothing refused or left open was in them. Every text of BMO's in `interview.json` carries its mark, and none stands as evidence of a person.
- **Labels through the handoff:** a reply that kept strictly to the prompt gave no label and 4 questions, because a line of the whole system comes with two names only. A reply that read the code gave 4 labels, all on the right questions.
- **Local `gemma3:1b`, directly:** C2 took 36.7 seconds (11,762 tokens in, 3,874 out) and was refused with 7 problems; the labels took 9.6 seconds and were refused with 30. The only file that changed was the record of each run.
- [Interpretation] With a capable agent the suggestions are worth having. The small local model is of no use for an import, and dp takes nothing wrong from it.

## Differences from the wave file

- **Two parts and two PRs**, as the wave file allows. The branch of 15a is `feat/w15a-guided-interview`, not `feat/w15-guided-import-interview`.
- **The count is in pages.** A long list is one page. One page for each thing would give a container of 100 folders 100 pages.
- **The files to open first are one page per container**, not one question per component.
- **Reading the interview needs no `import` permission.** Whoever may open the project may read the questions and answers. The wave file asked for `import`.
- **More routes than planned:** the two that find files, and the folder list of the hub.
- **A project's own known services stay in `intake.json`** (`services`). The wave file planned a small file of its own.
- **Enter approves only what dp can back**, or the only answer there is. The number keys work only while the focus is on the question or an answer.
- **"Standing questions" are called "general questions"** on the page.
- **Layers:** dp asks whether such folders are one component. It does not offer to group by feature.
- **Descriptions** can be taken from README lines and package descriptions. dp does not read comments in the code for them.
- **A file on this computer** has Copy path only. The wave file wanted one-click open where that is allowed.
- **A decision record found in the repository is not offered as a decision.** The wave file says that this needs a decision first.
- **A database, cache, queue or file storage that a provider runs** gets the provider's name among its technologies. The wave file wanted a tag for it.
- **Not planned, done:** which parts talk to each outside system; which part takes the calls that come in; packages inside another part; paths written with `~/`; the confirmation for a folder that brings its own settings; the fast review; the faults under "Found on the way".

- **15b: a button for each suggestion** ("Use this"), not a prefilled field, so that BMO's text is never saved by accident.
- **15b: a file on this computer** goes along for one direct run only. The wave file left the way open.
- **15b: BMO's suggestions are not committed.** The wave file did not say; the owner decided.
- **15b: BMO's questions are counted one by one**, dp's own in pages.

No "Stop and ask" condition was met. Before the build the owner answered Q15.1 to Q15.5 (in the wave file) and three questions about the plan (see "Questions, options and answers").

## Limits and not verified

**15a, what dp reads**

- dp does not read addresses inside the code, nor the ones in the environment values of Kubernetes files. A call that only stands there is found by a question.
- A `.csproj` file is read for its packages. It gives no container candidate.
- A folder with a single source file is no component candidate (`componentMinFiles`, 2 by default, can be changed in `intake.json`).
- `dp check` still warns about code that no component maps, also for folders a person rejected in the interview.

**15a, names and answers**

- Names are compared in a short form: "Order Service" and "order-service" are one name. A name with letters outside plain English is compared as written, without upper and lower case.
- A component that was moved to another container on main is asked about in both containers. It is not made twice.
- A typed part that was deleted on main can open the questions again that name it.
- Something that starts to call a container after "Which part takes the calls that come in?" was answered is in the list, but does not open that question again.
- When a known service is taken back, an entry in the intake that a person typed with the same system and kind goes too. dp cannot tell them apart.
- Without `interview.json`, dp does not know which texts of the intake a person only took. They then count as typed. So do not delete that file.
- A program of one file that is a linked copy of the shared catalog can get five questions at C3, not six.
- After Undo of an applied draft, its questions are asked again.
- When the own system is deleted by hand, the next C1 draft makes it again, because nothing can be built without it.
- A code path that a person typed and that is gone since stops the draft of its section. The message names it.
- In the generated walks of 15a, some walks made a new thing after everything was renamed by hand and saved again. 15b followed 21 such cases: each was something the person had asked for, that had waited because another kind of thing had its name. It is not a fault.
- After all lines are deleted by hand, one round of answers does not always bring all back, because C2 asks about a line only when C1 has its line again. Two rounds were enough in all 60 walks. The deleted line of a person or a webhook is not asked about again while the person or the webhook is still in the model.
- The answers are in git with the names of the people who gave them.
- An answer file holds at most 10,000 answers (`INTERVIEW_LIMITS`). In a test during the build, a compose file with 8,000 services gave 13,021 questions. This was not repeated at the merge.

**15a, left in place**

- `settings.secondsPerItem` in `intake.json` is still accepted and `effortItems` is still in the analysis. Nothing uses them any more.

**15b, BMO's suggestions**

- BMO's suggestions are on one computer. A colleague sees them only after asking BMO as well, or when both use the same server.
- A person that BMO finds under another name ("Bank customer" beside "Customer") is a question of its own.
- When BMO's answer leaves a service out and names only its job, on the service's folder, dp can put the job's texts on the service's question.
- A part that dp found and something a person typed under the same name become one box in a draft. When that box is rejected in the review and later built from the typed answer alone, dp takes it for the part too. A line of BMO's at that part can then be proposed once more, at this box.
- Where a compose file names only an image and dp cannot tell which folder it is built from, BMO's name for that part can stand on the folder's question, or be asked about as a new part.
- Key code that BMO gives for a part only BMO found is not shown on its question. It comes as a suggestion once the part is on main, where dp knows two or more files of it.
- A line whose end is gone, or was answered "No", stays out of the draft with its reason until its answer is taken away.
- After a "No" to something only BMO found, the page shows its short ID, because nothing of BMO's is kept with a "No".
- When a C1 line runs both ways, its question has one label, and BMO's first label is offered for it.
- A "No" to a candidate that a waiting part of an import covers makes that part ask to be planned again (the rule of Wave 33).
- The answers about C2 are not told to BMO at C3, apart from what is in the model by then. What was written under "Anything else dp should know?" there is told.
- An item rejected with 15a's code, before `was` was kept, stays rejected in the interview when it is accepted later.
- A file under a dot path that only the project's own list opens counts as closed when BMO's suggestions are shown.
- The proposal under one part of an import still says that a thing without evidence "needs an explicit accept", also in the guided import, where it does not.
- "Build the draft" is shown to a person who may not make drafts; dp then refuses.
- Masking does not see a secret in a plain sentence ("the password is …"), behind a name with a space (`api key = …`) or inside JSON that stands in a quoted text.
- Asked for labels, an agent that keeps strictly to the prompt cannot label a line of the whole system: it gets two names and no description.
- The evaluation cannot tell key code from cited evidence: a case that expects a file is also met when the file is only cited.

**Not verified**

- **No real repository of a person was scanned and answered.** All were samples or generated.
- **The wording of the questions was not tried by a person outside the build.**
- No screen reader was used, in either part. The browser tests of the interview ran in Chromium only.
- The skip list for folders was not checked with BMO on a real repository (manual test plan, U26).
- BMO's suggestions were not tried with a hosted model through dp's own connection. No direct run gave an answer that dp accepted; that way is covered by tests with canned answers.
- The real runs were made before the last fixes. On the final code both replies of the agent were read again, with the same suggestions line for line; no new prompt was written for them.

**Manual test plan:** the rows MT-DRAFT-467 to 473 (the start step) and 474 to 495 (the guided import) are in. The rows MT-DRAFT-496 to 522 (BMO in the guided import) are in too. None of the rows was walked by a person outside the build.

## For the owner

### Rotate a token

**Who is concerned:** a project whose compose file has a `build:` that is an address with a token or password in it, and that was scanned with dp before this version.

**What happened:** the scan wrote the address as it stood, the token included, into `architecture/import/evidence.json`. That file is meant to be committed, so the token can be in git. The same holds for an image name, a start file or a handler that looks like a secret. (`src/import/scan.ts` before the merge; the test is "a build address is not kept" in `interview-scan.test.ts`.) BMO's prompts mask such values in every data block, so the file in git is what matters.

**What to do:**

1. Search `architecture/import/evidence.json` for `build=` with `://` or `@` behind it. Look at older versions in git too.
2. If a token is there, make a new one where it was issued and switch the old one off. A new scan does not take the old token out of the git history.
3. Scan again (`dp scan`, or Scan on the Import page). Only a new scan rewrites the file. It now says `build=(an address, not kept)`.
4. Commit the new file.

No evidence file is in dp's own repository.

### Run it on a real codebase

The wave file asks for one run on a codebase of the owner. It was not done. What to look at: whether the number of questions is right, whether each question can be understood without help, which questions were useless, and what the draft still gets wrong. Section 32, U26 of the manual test plan (the folder skip list with BMO) fits in the same run.

### Read the general questions

The wave file ends with the owner's review of their wording. They are at the end of this file.

## Notes for the release entry

**Added**

- "Guide me" on the Import page: after a scan, dp asks questions about what it found and what the code cannot say, one page at a time, and turns the answers into one draft per level. No LLM is needed.
- "How do you want to start?" for a new project and on an empty landscape: from code with or without an LLM, by hand, by hand with LLM help, the demo, a model that is already in a folder, or a copy.
- The scan also reads README lines, package descriptions, owners from a CODEOWNERS file, links between compose services and packages it does not know. It asks about them instead of leaving them out.
- Folders with tests, documentation, examples and the like are no longer proposed as components. The Import page lists them, each with "Add back".
- An import file can carry key code. An older dp refuses a file that does.
- `dp scan` says how many questions wait.

**Changed**

- The Import page starts with the guided import. The other steps are under "Advanced", each marked "no LLM" or "needs an LLM".
- The readiness report counts and names what is left. The estimate in minutes and the percent are gone, also from `dp scan --json`.
- The review of an import says "You accepted this; dp could not check it" where that is so.
- A project scanned before needs one new scan.
- A folder that is added to a hub with its own accepted roles or "not a secret" list needs a confirmation.

**Fixed**

- The scan no longer writes the address of a compose `build:` into the committed evidence file. If a compose file of yours had a token in such an address, change the token and scan again.
- The draft of a container with thousands of files is made in seconds.
- An import for one container no longer lists the components of other containers as missing.
- The files in `architecture/import/` are no longer read or written through a link that leads out of the project.
- A scan is refused while dp cannot read the intake, instead of running as if no path were closed.

15b:

**Added**

- "Ask BMO about this level" in the guided import: BMO's names, descriptions, labels and files stand beside dp's own proposal, each with a button that fills the field. Nothing is saved or drawn until a person says so.
- What only BMO found, and BMO's own questions, are pages of the guided import.
- One prompt to copy into a chat app, for people without a coding agent or a key.
- BMO is told what a person answered and wrote in the guided import, and can read files the person names.
- An import by BMO can propose key code. dp checks each entry.

**Fixed**

- Label suggestions that came back through the Import page's handoff now replace "Uses".
- A password behind another key on the same line is masked in prompts and refused in texts that dp saves in the project.
- Sections with default owners in a CODEOWNERS file are read.

## Questions

- **OQ-COD-4:** do the keys of the guided import need an off switch? Answered after the merge (2026-12-23), as recommended: no. The number keys act only while the focus is on the question or on one of its answers; a report of an answer that a key picked by mistake is the reason to look again. Recorded in COD-17.
- 15b leaves no question open.

## Feedback

## Questions, options and answers

_From the wave file, copied word for word, except the last table, which holds three questions about the plan. First what the owner answered before the wave was planned in detail, then the questions with their options._

### Owner answers

- **0.3:** Make all the deterministic calls first, then ask the user. A UI with "x of y" questions. Show what dp would label and let the user approve or disapprove. Grouped questions. More questions rather than fewer. Preliminary text and choice questions. Assume the user knows basic information about the project.
- **Q15.1:** "The interview should be dependent on the codebase. Tend to lean towards more questions than less. Definitely need at least a few questions per interview." Applied: questions come from what the scan finds; dp asks when in doubt; a floor of 6 per level's interview, filled from a fixed bank of standing questions. The "one interview, a draft per level" shape (option 1) is kept, since the answer says "per interview" and COD-02 wants one level at a time.
- **Q15.2:** "Yes it is final accept, but users can also add some additional context as a free-form text or reference local files." Applied: the card approval is the person's decision, not evidence (still not for items the scan could not back with evidence under "Approve all of these"); a note on each card, general context, and file references (see "Adding context").
- **Q15.3 ("save the answers locally", then "include it as well"):** everything in `architecture/import/interview.json`, committed with the intake, including the general context and file references. Because it is committed, a context text with a secret-looking value is refused and the screen says where it is saved.
- **Q15.4 and Q15.5 (best thinking):** as recommended. A "Guide me" button at the top of the Import page, with the current sections under "Advanced"; 15a (the interview and the draft without BMO) first, then 15b (BMO cards, "BMO suggests", never pre-approved, BMO's own questions last).
- **Lines between parts:** component-to-component lines in the cards come from the scan's import graph, which Wave 5 part C builds with one pattern-table reader for the major languages (approximate; the card says "found by pattern").
- **Shared helpers:** there are no file-role cards; the per-component card is "main files and functions".
- **How do you want to start?** One step in the New project dialog and the empty landscape (HUB-01); the first-run wizard stays planned.
- **Review effort:** the minutes are dropped; counts stay; BMO's size is shown only with an LLM configured; the report never prints "100%".
- **Large repositories:** a draft per container at C3; the Import page says very large repositories go to C2 for all and C3 for chosen containers.
- **A click is a decision, not evidence** (review wording "You accepted this; dp could not check it").
- **Vision:** this wave is feature H, and the clearest answer to "understanding an existing codebase is hard".

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file. They come from the answer to 0.3._

### ★Q15.1 One interview, or one per level?

**Analysis.** COD-02 brings a codebase in one C4 level at a time, with a draft per level. Your answer asks for one flow with "x of y" questions.

**Options**

1. **One interview, a draft per level.** Steps 1 and 2 are asked once. Then each level is answered and imported on its own, so the model stays reviewable (COD-02). "x of y" counts the current level, with the later levels listed as "still to come".
2. **One interview, one draft.** Faster to click through, but one very large draft to review.

**Recommended.** Option 1.

**Owner's thinking:** The interview should be dependent on the codebase. Tend to lean towards more questions than less. Definitely need at least a few questions per interview.

**Applied.** Questions come from what the scan finds, so a codebase with a broker gets broker questions and one without gets none. When a fact could be asked or assumed, dp asks, and dp asks about every object it would create. **A floor of 6 questions per level's interview**: if the scan yields fewer, dp fills up from a fixed bank of standing questions (at least 8 per level, worded in code, never generated), and the screen says it did. The owner reviews the wording of the bank as a closing step. 'One interview, a draft per level' (option 1) is kept, reading 'per interview' that way and because COD-02 wants one level at a time.

### ★Q15.2 Is a click in the interview the final accept?

**Analysis.** Today an unverified item needs an explicit accept in the review (`review.ts:754`). If the user has already approved the card, asking again is noise; but a card approved quickly with "Approve all" is a weaker check than the review.

**Options**

1. **The card approval is the accept** and is recorded with who made it. The review screen still shows every item and its level.
2. **The interview only proposes.** Everything is reviewed again afterwards.

**Recommended.** Option 1, but "Approve all of these" never covers items the scan could not back with evidence. Those need their own click.

**Owner's thinking:** Yes it is final accept, but users can also add some additional context as a free-form text or reference local files.

**Applied.** The card approval is the person's decision, not evidence (a group's 'Approve all of these' still never covers items the scan could not back with evidence). Beside it: a **note on each card** (typed text, which can back that item as evidence), **general context** in a free-text box, and **file references**. A file inside the code root is read through the file gate (text only, redacted) and can go to BMO as data; a file elsewhere on the computer is kept as a path only; BMO reads it only when the person picks that one file for one run (the `local:` kind of Q3.5, SEC-03).

### Q15.3 Where the answers live

**Recommended.** `architecture/import/interview.json`, next to the intake, outside the model and with a fixed key order. BMO's questions stay in the checklist and appear in the interview as one group.

**Owner's thinking:** Save the answers to the questions locally, go with your best thinking

**Applied.** Everything goes in `architecture/import/interview.json`, committed with the intake: the answers, the card notes, the general context and the file references (your 'include it as well'; the earlier split with a git-ignored file is dropped). Nothing is sent anywhere. **Because it is committed,** dp refuses to save a context text that contains a secret-looking value (as a decision does, COD-03), and the screen says 'saved in the project and committed with it'. A file outside the code root is kept as a path, written with `~/` where possible, so a user name does not end up in git.

### Q15.4 Where it sits on the Import page

**Recommended.** A "Guide me" button at the top that opens the interview full width. The current sections (scan, readiness, bring in a level, labels) stay under "Advanced" for people who want the manual route and for the handoff file.

**Owner's thinking:** Go with your best decisions

**Applied.** As recommended: a 'Guide me' button at the top of the Import page; the current sections stay under 'Advanced' for the manual route and the handoff file.

### Q15.5 BMO's part

**Recommended.** Build 15a first: the interview and the draft without BMO. Then 15b: BMO adds name, description and label cards marked "BMO suggests", never pre-approved, and BMO's own questions appear last.

**Owner's thinking:** Go with your best decisions

**Applied.** As recommended: 15a (the interview and the draft without BMO) first, then 15b (BMO adds name, description and label cards marked 'BMO suggests', never pre-approved; BMO's own questions last).

### Three questions about the plan (December 23, 2026)

Asked before the build, when the plan met the code. The answers are the options the owner picked.

| Question | Picked | What it means |
| --- | --- | --- |
| How does "From existing code" work in a hub, before the code folder setting of Wave 17b? | Pick a folder in the hub | A project starts from a folder that is inside the hub already. The code folder setting stays in Wave 17b |
| How does a long list count? | One page, one question | A page with a row for each thing is one question. Each row keeps its own decision |
| Are BMO's suggestions that nobody took committed? | Out of git | They stay on the computer. Only what a person takes is in `interview.json` and in git |

## The standing questions, word for word

These are the questions of the fixed bank (`src/import/interviewBank.ts` at `f8918a1`), for the owner to read. The question, the reason, the answers and the names of the fields are copied from the code by a script. The last column is a summary of the conditions in the code. The page shows the questions in a slightly different order: first what makes things, then the lines between them.

- Every question also has the answer **I don't know** (key 0), and a place for a note or a file.
- `{container}` stands for the name of the container, `{repos}` for the repositories a person named in step 1.
- "To reach six" means: only when the scan gave the level fewer than six questions, taken from the top until there are six.
- A question that has an answer stays on the page, whatever the last column says.
- Note 1, "a sign of a web part": a published port, a webhook route, a Kubernetes workload, a serverless function, or "Customers or the public" ticked in step 1.
- The questions of step 1 and the questions about what the scan found are not here. Their wording is in `src/import/interviewFamilies.ts`.

### C1: people and systems (8 questions)

| # | Question | Why dp asks (shown below it) | Answers, and what a person fills in | Asked |
| --- | --- | --- | --- | --- |
| 1 | Which outside systems or services does it talk to that the code does not show? | dp reads packages, and the addresses in settings and compose files, not the ones inside the code. Think of sign-in, maps, monitoring, analytics, a language model or a bank. Your own company's systems come next. | 1. These: rows “Systems”: System; What passes between them; Direction (To it / From it / Both ways); What it is or does [optional]<br>2. No others | Always |
| 2 | Which systems of other teams in your company does it use or feed? | They are easy to forget, because they are reached like any other address. | 1. These: rows “Systems”: System; What passes between them; Direction (To it / From it / Both ways); What it is or does [optional]<br>2. None | Always |
| 3 | Who keeps it running: an admin, a support team, someone on call? | They use the system too, often through another door than its users. | 1. These people: rows “People”: Role; What they do with it; What it is or does [optional]<br>2. Nobody in particular | Always, but not when “Staff or admins” was ticked in step 1 |
| 4 | Does another system call it, start it or send it something? | The code shows what it calls, not who calls it. | 1. Yes, these: rows “Systems”: System; What it asks for or sends; What it is or does [optional]<br>2. No | Always, but not when “Other systems” was ticked in step 1 or a webhook question asks it |
| 5 | Who signs people in? | dp found no sign-in service. | 1. This system itself<br>2. Another service: field “Service”<br>3. Nobody signs in | To reach six: a sign of a web part (note 1), and no sign-in service found |
| 6 | Does it send email, text messages or push messages to people? | dp found no service for it. | 1. Yes, through this service: field “Service”<br>2. No | To reach six: a sign of a web part (note 1), and no service for email or text messages found |
| 7 | Does anyone send it files, or get files from it (a partner, an export, a spreadsheet)? | Files that move by hand or at night do not show in the code as a connection. | 1. Yes, these: rows “Who”: System or company; Which files; Direction (They send to it / They get from it / Both); What it is or does [optional]<br>2. No | To reach six |
| 8 | Is there a step that a person does by hand, outside the code? | An approval, a correction or an upload is part of how the system works. | 1. Yes, these: rows “Steps”: Who does it; What they do; What it is or does [optional]<br>2. No | To reach six |

### C2: containers (12 questions)

| # | Question | Why dp asks (shown below it) | Answers, and what a person fills in | Asked |
| --- | --- | --- | --- | --- |
| 1 | Is there a database, a queue or a cache that the code does not show? | dp sees only what a file of the project names. | 1. Yes, these: rows “Stores”: Name; Kind (Database / Queue / Cache / File storage); Technology [optional]; Used by [optional]; What passes between them [optional]<br>2. No | Always |
| 2 | Which parts talk to each other, or to an outside system, that dp did not ask about?<br>**When no line between the parts is known:** dp found no line between the parts. Which of them talk to each other, or to an outside system that dp did not ask about? | dp reads packages, and the addresses in settings and compose files, not the ones in Kubernetes files or inside the code. A queue does not show who takes the messages. | 1. These: rows “Lines”: From; To; What passes<br>2. None | Always, with two or more containers that do something |
| 3 | Which parts of this system live in another repository? | They belong to the picture although dp cannot read them here.<br>**When step 1 names other repositories:** You named other repositories of this system: {repos}. What runs from them belongs to the picture although dp cannot read it here. | 1. These: rows “Parts”: Name; Technology [optional]; What it is or does [optional]<br>2. None | Always when step 1 names other repositories; else to reach six. Never when step 1 says that this is the whole system |
| 4 | What do people open to use it: a website, a mobile app, something else? | The part people see, or a tool for admins, may be in another repository. | 1. These: rows “What people open”: Name; Kind (Website / Mobile app / Something else); Technology [optional]; Calls [optional]; What it is or does [optional]<br>2. dp found it already | To reach six: a sign of a web part (note 1) |
| 5 | Are there background workers that run apart from the web part? | They often come from the same code, so nothing in the files tells them apart. | 1. Yes, these: rows “Workers”: Name; Technology [optional]; What it is or does [optional]<br>2. They run inside the web part<br>3. There are no workers | To reach six: a sign of a web part (note 1), and no question about parts with the same code |
| 6 | What does a request pass first: a gateway, a load balancer, a content network? | It is usually set up outside the code. | 1. This: rows “In front”: Name; Technology [optional]; Passes requests to [optional]<br>2. Nothing: requests come in directly | To reach six: a sign of a web part (note 1) |
| 7 | Does something outside the code start it on a schedule? | A timer that is set up on a server or in a console does not show. | 1. Yes, this: rows “Timers”: Name; Technology [optional]; Starts [optional]; What it is or does [optional]<br>2. No | To reach six: no CronJob found |
| 8 | Where does it keep the files it receives or makes? | dp found no file storage. | 1. Here: rows “Places”: Name; Technology [optional]; Used by [optional]<br>2. It keeps no files | To reach six: no file storage found |
| 9 | Is there another program that people run by hand with it: a script, a notebook, a command line tool? | Such tools often read or change the same data. | 1. Yes, these: rows “Programs”: Name; Technology [optional]; Works with [optional]; What it does there [optional]<br>2. No | To reach six |
| 10 | Is there a part that only reads its results: a report, a dashboard, another program of yours? | The code that writes a result does not say who reads it. | 1. Yes, these: rows “Readers”: Name; Technology [optional]; Reads from [optional]; What it is or does [optional]<br>2. No | To reach six |
| 11 | Does it get settings or passwords from a store outside the code? | Without it the system does not start, so it belongs on the diagram. | 1. Yes, this: rows “Stores”: Name; Technology [optional]; Used by [optional]<br>2. No | To reach six |
| 12 | Is its data copied to another place: a backup, a second database, a data warehouse? | A copy is usually set up outside the code, and other people may read it. | 1. Yes, here: rows “Places”: Name; Technology [optional]; Copied from [optional]<br>2. No, or it has no data | To reach six |

### C3: inside a container (14 questions)

| # | Question | Why dp asks (shown below it) | Answers, and what a person fills in | Asked |
| --- | --- | --- | --- | --- |
| 1 | Which parts does {container} have that dp did not find? | dp finds a component by its folder. A part can also be one file, or a step inside one. | 1. These: rows “Parts”: Part; Its file or folder [optional]; What it is or does [optional]<br>2. None | Always, but not when the next question is asked |
| 2 | Which of these files of {container} are parts of their own? | It has no folders dp could take for components. Tests are not listed. | 1. The ticked ones: field “Files”. Hint: “Each becomes a component with the name of the file. You can change the name in the draft.”<br>2. None: together they are one thing | Always, when the container has no component folders and two or more source files |
| 3 | Which part of {container} takes the calls that come in? | The diagram of its parts shows where a call from outside arrives. | 1. These: rows “Lines”: Who calls; Part; What passes [optional]. Hint: “Leave “What passes” empty to take the words the model has for the call.”<br>2. No single part | Always, when it has a part and something on main calls the container itself |
| 4 | Which part of {container} reads and writes the stored data? | Imports show which part uses which, not who touches the database. | 1. These: rows “Lines”: Part; Store; What passes [optional]<br>2. All of them, or none | Always, when it has a part and main has a store |
| 5 | Which part of {container} talks to an outside system? | It is the part to change when the other side changes. | 1. These: rows “Lines”: Part; System; What passes<br>2. None | Always, when it has a part and main has an outside system |
| 6 | Which of these folders are layers of one part, not parts of their own? | A folder can hold one slice of every feature. | 1. The ticked ones are one component: field “Name of the component”; field “Folders”<br>2. None: each is a part | To reach six: two or more component folders, and no question about layers |
| 7 | Which parts of {container} call each other in a way that imports do not show?<br>**When no line between the parts is known:** dp found no line between the parts of {container}. Which of them call each other? | Events, plugins and parts that are put together at the start leave no import. | 1. These: rows “Lines”: From; To; What passes<br>2. None | Always when it has two or more parts and no line between them; else to reach six with two or more parts. Not when the layers question is asked |
| 8 | Where does a run or a request start in {container}? | It is the first place a new reader looks for. | 1. Here: field “File, and the name in it”<br>2. There is no single place | To reach six: not when the container has key code and two or more source files |
| 9 | What does {container} read, and what does it write? | A path or a name that is given when it starts does not show in the code. Leave out what the model has already. | 1. This: rows “Data”: What, for example orders.csv; Kind (File or folder / Database / Queue / Another system); Reads or writes (Reads it / Writes it / Reads and writes it)<br>2. Nothing that needs a box | To reach six |
| 10 | Where is the most important rule or calculation of {container}? | It is what a change must not break. | 1. Here: field “File, and the name in it”<br>2. There is no such place | To reach six |
| 11 | Which file says what can be set in {container}? | Whoever runs it has to know what to set first. | 1. This one: field “File, and the name in it”<br>2. It has no settings | To reach six: two or more source files |
| 12 | Does something run in the background inside {container}, such as a timer or a clean-up? | It has no folder of its own in most code, and it explains what nobody seems to call. | 1. Yes, this: rows “What runs”: Name; What it is or does [optional]<br>2. No | To reach six |
| 13 | Which file shows best how {container} is used: an example, or a test? | It is the fastest way in for a new reader. | 1. This one: field “File, and the name in it”<br>2. There is none | To reach six: two or more source files |
| 14 | Which framework or library is {container} built around? | It decides how the parts are cut, and it belongs in the technology of the container. | 1. This: field “Framework or library”. Hint: “Separate several with commas.”<br>2. None: only the language | To reach six: not a linked copy of the shared catalog |
