# Wave 33 review: BMO in pieces

|               |                                                                                                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**      | 33, BMO in pieces (33a: the chat in turns, stored conversations, the old fixed limits removed; 33b: imports of C2 and C3 and label suggestions in parts, merged into one draft; COD-08, COD-09, COD-13, COD-16)                                        |
| **Release**   | 0.10.0 (with Waves 5, 14a, 15)                                                                                                                                                                                                                        |
| **Branch**    | 33a: `feat/w33a-turns`. 33b: `feat/w33b-import-parts`. Each in its own worktree                                                                                                                                                                       |
| **Merge**     | 33a: PR #66, merge commit `0307707`, December 22, 2026. 33b: PR #67, merge commit `3091240`, December 22, 2026                                                                                                                                        |
| **Size**      | planned M; built L in two parts. 33a: 80 files, about 9,900 lines added (5,400 in `src/` and `ui/src/`, 3,900 in `tests/`). 33b: 84 files, about 6,900 lines added (3,200 in `src/` and `ui/src/`, 3,100 in `tests/`)                                                                                                          |
| **Real runs** | Split questions and split imports through the handoff and the command route with three hosted models of different sizes, and a split question on the local `gemma3:1b`. See "Real runs"                                                                 |

## What was built

### 33a: turns and conversations in the chat

1. **A question too large for one prompt is split** (`src/assistant/turns.ts`). It is split by the objects it names, by one object's children, or by the boxes of the diagram in view, and never inside an item. Every part has its own preview and hash. A last turn combines the parts' answers. One turn stays the default; the plan comes first only when one turn would be refused, or would lose an object the person named. At most 20 parts.
2. **Two prompt templates**, `ask-part@1` and `ask-combine@1`. The combine turn cites the parts' statements (`2.3`: part 2, statement 3) and is never rated above what it cites. Held-back statements never go in.
3. **Stored conversations** (`src/assistant/conversations.ts`): `.dp/bmo/conversations/<owner>/<id>.json` in the project's `.dp/`, private to the person, the newest 50 per person and project. Each file is sealed with a key kept outside every project. It never holds a prompt, a quote, a picked file's content or a "send as it is" choice; values that look like secrets are masked.
4. **Account IDs.** A new account in the users file gets a random `id`, so someone added later under the same name does not see the earlier person's chats. Removing a person deletes their conversations in the projects dp knows.
5. **The fixed limits are gone.** The 24,000-token cap on code in the chat is removed, and a question can name 50 objects (was 10). With no window known only the run budget limits a turn, and the sheet says "limit not set".
6. **"Ask again with X included"** for an item left out for its size.
7. **The routes** (`src/server/routes/bmoConversations.ts`): list, open, plan, plan the rest again, delete. `preview`, `run`, `handoff` and `handoff/result` take `conversation`, `turn` and `again`. One sender per turn; a handoff answer says which prompt it is for (`dp`, a tag).

### 33b: imports and labels in parts

1. **What a level is split by** (`src/assistant/importParts.ts`): the scan's candidates that are not ignored, ordered by folder, so a service's package and its Dockerfile stay together. For labels: the relationships that have none. What belongs to no candidate goes with the first part.
2. **What a part must hold**: the facts of its candidates, the import lines that touch them, the files behind the facts, the entry points and, at C3, the first files of each folder. Other files only fill what room is left, so leaving them out is no reason to split.
3. **A part knows the others** (template `import-level-part@1`): what the parts before it proposed, and the candidates that have no object yet. It may name such a candidate (`c2:stock`) as an end of a relationship, so a line between two parts is not lost.
4. **A part makes no draft.** Its answer is checked as any import file, on a copy of the model with the earlier answers applied, and stored in the conversation. A part can be asked again; later parts say that an earlier one changed.
5. **The merge** (`src/import/mergeParts.ts`): fixed rules, no LLM. Parts count in the order of their numbers, whatever order they were sent in. The first value that is not empty wins, field by field. Each difference, and everything left out, is a warning. The same parts and model give the same bytes. The ordinary import check and one draft follow.
6. **A draft from some of the parts** is allowed, and can be made again when more are answered.
7. **The route** `POST /api/bmo/conversations/:id/draft`; `POST /api/bmo/conversations` and `/plan` take imports and labels too.
8. **The page** (`ui/src/pages/ImportParts.tsx`): the split offered in the preview and under "Use your own coding agent", the card with the parts, "Your imports in parts".
9. **The Import page's own handoff says when parts would help**: `split` in the answer of `POST /api/import/handoff`, a line in `dp scan --prompt`.

### Found on the way and fixed (33b)

- **An object's own text for BMO** (`objectText` in `modelText.ts`) did not say when a relationship is used or what data it accesses; the text of the whole model did. A model could so say that a conditional call always happens. Both are in the text now.
- **The importer** (`importer.ts`): a relationship without an ID could take the ID another relationship of the same file asks for, and the import was refused. It no longer does.
- **An evidence file with an absolute path in it** made the readiness analysis walk up its folders without an end. The walk stops at the top now.

### Demo and evaluation

- Two evaluation cases: `ask/held-payment-email` (the turn that combines two parts, 33a) and `import-level/c2-last-part` (the last part of a level, 33b). A case file may hold `turn`. There are 29 cases.
- The demo model did not change.

### Public surface

`tests/fixtures/surface.json` changes, and why:

- **Routes (33a):** `GET` and `POST /api/bmo/conversations`, `GET` and `DELETE /api/bmo/conversations/:id`, `POST /api/bmo/conversations/:id/plan`. The page needs them to list, open, plan and delete. Those that change something need `bmo.run`; the reads answer only the caller's own.
- **Route (33b):** `POST /api/bmo/conversations/:id/draft`, permission `draft.create` (and `bmo.run`, checked in the handler). It makes the one draft of the parts.
- **The shape of a conversation file** is a new section, so a change to it is seen. 33b adds the checked import file of a part, what it rests on, its warnings and the draft made from it.
- **`dp users remove`** says in its help that it deletes the person's conversations, and with `--users` where it looked.
- No `dp.*` key, exit code or permission was added. The users file gains the optional `id` of an account; older files open unchanged.

## How it was checked

### Commands

- **33a:** `npm run ci` passed on the last commit `7e68e79`: 4,581 unit and API tests, 630 browser tests, the demo and package checks.
- **33b:** `npm run ci` passed on the last code commit `e533528`: 4,716 unit and API tests, 640 browser tests, the demo and package checks. The run before it (`6b48538`) had one failed browser test, see "a fault the full test run found once" below. The commit that closes the wave changes documents only.

### Tests added

- 33a: `bmo-turns`, `bmo-conversations`, `bmo-conversation-api`, `bmo-turns-text` (unit), `bmo-turns.spec.ts` (browser), and cases in `bmo-ask`, `bmo-eval`, `people-api`.
- 33b: `import-merge`, `bmo-import-parts`, `bmo-import-parts-api`, `bmo-import-parts-more`, `import-parts-text`, `bmo-access-words` (unit), `import-parts.spec.ts` (browser), and cases in `bmo-eval`, `cli-import`, `import-security` and `scale` (the parts of 200 services, the merge of 20 parts, and an answer near the most an import file holds).

### Reviews

**33a.** The code review found four problems, all fixed in `157c153`: the next question left out an answer that could not be stored without saying so; Cancel was recorded as a model failure; "Ask again" was offered for a picked local file, where it always failed; a failed command run left its prompt in the shared handoff folder. The security review had no High or Medium finding; it found that the last of these fixes could itself give an error 500 (`7e68e79`). The accessibility check led to `5db3448`.

**33b, security** (read only, before the UI): no High or Medium finding. Three smaller points, fixed in `2143243`: the draft of labels wrote over a label a person had typed meanwhile; a prompt with a value sent "as it is" stayed in the handoff folder when its answer was not stored; the walk without an end (above).

**33b, code review of the server** (read only): ten points. Eight fixed in `9b4934d`, each with a test that fails on the code before it:

| Found | Now |
| --- | --- |
| A relationship between a container and a candidate inside it passed its part and refused the draft of all parts | Refused in the part at C3; left out with a warning at the merge |
| One code path that was gone since refused the whole draft | Left out with a warning |
| At C3 a candidate could be taken for the component of another folder with the same last name | Never; the relationship is left out with a warning |
| A relationship ID one part asks for could be taken by another part's relationship | The importer keeps it free |
| A third part's name for a merged object was not followed | It is |
| A new object and a renamed one with the same name refused the draft | The renamed one keeps its name, with a warning |
| Technologies of a half of a `via` relationship were dropped without a word | A warning |
| Two objects of different parts with one code path: no word | A warning |

The ninth, a list that was copied for every file, is fixed too. The tenth, what belongs to no candidate when its part lost all of them, came up again in the final review and is fixed there.

**33b, accessibility:** six points, all fixed in `ba35a58`, with browser tests. The keyboard was lost after the last import was deleted and after Send; a preview closed without sending moved it to another part; Cancel did not say what it cancels; a part's result showed IDs in place of names. In the same commit: "Plan the parts again" is there when every part is answered too (a new scan can bring something new), and the card no longer offers "through BMO" where the person's own agent program is set, which the server refuses for an import.

**33b, final code review:** six points, all fixed in `61dbeee`, each with a test that fails on the code before it:

| Found | Now |
| --- | --- |
| A line to a database or cache of a compose file was lost, or drawn to a service beside the compose file with no warning | The object is found by the evidence it cites; when that cannot be told, the line is left out with a warning |
| Planning again could drop what belongs to no candidate without a word, when the candidates of its part had all left | It gets a part of its own |
| A relationship the merge left out still gave its technologies and code paths to another one | It gives nothing |
| One label a person had typed on a second relationship of the same two refused the draft of all labels | That one label is left out with a warning |
| A draft with nothing in it was made and reported as ready | Refused, with why; a draft that only brings questions is still made |
| The page could stay on "Planning the parts" when an import was deleted meanwhile | It does not |

The saved answers of the three models (see "Real runs") gave the same drafts after these fixes.

**33b, final security review** (read only): nothing Critical or High. All three points are fixed in `6b48538`, with tests:

- **Medium, older than this wave:** evidence in an import file could ask whether a file in the project's own folders holds certain words, and so guess at another person's handoff prompt. A part's answer was a second way in. The import's checks and its review now skip those folders, as every other reader of code does.
- **Low:** the merge was quadratic: an answer near the most a file holds took 13.5 seconds, and takes less than 0.1 now.
- **Low:** the block about the other parts went through the index for cites, which an import does not use. The prompts and their hashes did not change.

**33b, a check of the last two fix commits** (read only) found five points, all handled in `e533528`:

- **Two faults of the fix for compose files, each with a test that failed first.** A database that cites the package file of its service could be taken for the service, so a line to the service was drawn to the database with no warning. And functions or scripts that share one file were found by nothing. Evidence now finds only what has no folder; where there is code (also at the top of the repository) only an object with code is taken; and a shared file's folder counts again.
- **A limit, now stated** (below): a workload in a Kubernetes file that is called other than its service.
- **Two sentences:** the docs now say what happens to answers that hold questions and proposals that no longer fit (refused, with why), and the row of an answered part that covers no candidate no longer reads as if its candidates had left.

**33b, a fault the full test run found once:** a preview closed at the very moment its answer came left the keyboard on another part. The page now looks at the part's state and not at a note that was set a moment late. A test presses Escape in that moment; it fails on the code before. That this is what the one failed run met is an interpretation: the sign was the same.

### Real runs

All on generated or scratch projects, with dp's key folder and settings kept apart from the owner's.

- **Split question, local `gemma3:1b`** (33a): the parts ran and were stored; the combined answer was cut off at the model's reply limit, and dp said so.
- **Split question, three hosted models of different sizes** (33a, through the command route): 12 objects, a window of 8,192 tokens, 3 parts and the combining turn. All 15 answers (one turn and split, three models) were accepted, with nothing held back; the combined answers had 11 to 14 statements, all cited. No wrong statement was found by hand.
- **Split C2 import, the same three models** (33b, through the handoff): 12 services, a window of 24,576 tokens, 5 parts. All 15 answers passed the first time. Every draft had the 12 services. Two drafts had all 12 start-up dependencies of the compose file as relationships; the third model asked whether `depends_on` is a real call and drew none, which is a fair reading.
- **Split C3 import, the same three models** (33b, after the fixes of the code review): 8 component folders that call each other in a ring, a window of 20,480 tokens, 3 parts. All 9 answers passed the first time. Every draft had the 8 components and exactly the 8 calls of the code, three of them between parts, with no warning.

## Differences from the wave file

- **Two parts and two PRs.** The design reviews showed that the wave is larger than its "M".
- **Only some requests can be split:** chat questions, C2, C3 and labels. Explain, challenge, the draft tasks, describe-to-model and C1 are still refused when too large, naming the window, the estimate and what to narrow.
- **Conversations live under an owner's folder** (`<owner>/<id>.json`), not in one folder, and are sealed. The wave file had neither.
- **Accounts got an ID.** A person was only a name before.
- **An import has no combining turn.** dp merges by rules.
- **A provider that says "too long"** leaves the turn open with a suggested smaller window, as planned; the rest is then planned again.
- **No separate template for labels in parts:** the existing one takes fewer relationships.
- **Evaluation cases are in `demo/bmo-eval/cases/`**, not `tests/bmo-eval/cases/` (Wave 30 put them there).
- **Not planned, done:** the split hint of the Import page's own handoff, and the fixes under "Found on the way".

No "Stop and ask" condition was met.

Owner answers (2026-12-22, before the build):

| Question | Answer |
| --- | --- |
| Who sees stored chats, and how many are kept? | Private to the person; the newest 50 per person and project; secrets masked |
| When is a request split? | One turn stays the default, with an offer to split. The plan comes first only when the request would be refused or would lose an object that was named |
| With no known context window? | Both old limits go. Only the run budget limits a turn ("limit not set") |

## Limits and not verified

**Both parts**

- At a window of about 4,000 tokens most requests cannot be split: the fixed text takes most of it.
- A project moved to another computer, or copied without dp's key folder, does not show its old conversations. `dp credentials backup` does not include their key.
- Conversations made with sign-in off are not shown while it is on.
- An agent program that dp starts can read files as the account that runs dp, other people's stored conversations included.
- dp's token estimate can be 25 to 30% low (10,089 estimated, 12,964 counted by a local runtime in one run).
- The planning limit is wall-clock time: 10 seconds for a question, 30 for an import or labels. A slow computer can reach it where a fast one does not.
- A value the model rewrites or splits across its answer is not recognised by the masking.
- With `keepPrompts` on, run logs keep prompts after a conversation is deleted.
- An unanswered prompt for one's own agent stays in the folder until the next one is written.
- The CLI does not split. `dp bmo run` and `dp scan --prompt` say when the app can.

**33a**

- An answer dp could not store is not part of the next question's context; the chat says so under it.
- A conversation over about 1 MB takes no new question.
- A person who loses `bmo.run` can read but not delete their chats.
- "Unknowns" are matched to left-out items by name, which is approximate.

**33b**

- An answered part whose own candidates all left the scan keeps its answer and cannot be asked again.
- A line to something that only a compose file or a Kubernetes file names (a database, a cache, a workload called other than its service) needs an object with that name, or one that cites it as evidence and is not another candidate's object. Else the line is left out with a warning.
- Two parts can propose one thing under two names in two places. dp says so when both name the same code path, and cannot know otherwise.
- At C2 a relationship between a system and a container that is still only a candidate passes the part's check, and is left out of the draft with a warning.
- Without a readable scan the draft is still made; ends that are candidates cannot be looked up then, and a warning says so.
- A preview's list of left-out files for a part does not name the files of other parts.

**Not verified**

- No screen reader was used, and neither Safari nor Firefox for the new pages. The handoff of a part was not driven by keyboard alone.
- No run with a cloud API key through dp's own providers: the hosted models ran through the command route and the handoff.
- The split imports with real models were run on two generated projects with clear folders and no database in the compose file. The database case is covered by tests only.

## Notes for the release entry

**Added**

- BMO splits a chat question that is too large into turns. Each is previewed and confirmed on its own, and a last turn combines the answers.
- BMO's chats are kept: open, continue or delete them. Only you see yours; the newest 50 per project are kept, with secrets masked.
- "Ask again with X included" for something BMO was not shown because of its size.
- Imports of C2 and C3 and label suggestions can be asked in parts. dp puts the answers together into one draft by fixed rules, with no LLM, and names every difference in a warning.
- The prompt for your own coding agent says when it left something out for its size and parts would hold it.

**Changed**

- A question can name up to 50 objects (was 10), and the chat has no fixed limit on code: it follows the model's context window.
- `dp users remove` also deletes the person's stored conversations.
- What BMO reads about an object says when each of its relationships is used and what data it accesses.

**Fixed**

- The check and the review of an import file no longer read the project's own folders, so an import file cannot be used to ask what another person's handoff prompt says. A code path into `architecture/` in an import file is refused as one that does not exist.
- An import with a relationship that asks for an ID is no longer refused because an earlier relationship of the same file took it.
- A changed scan file with an absolute path no longer hangs the Import page.

## Questions

None open.

## Feedback

## Questions, options and answers

None open. Settled in COD-08, COD-09 and COD-13: turns and conversations built once here and used by Waves 15, 20 and 22; each part previewed and confirmed; the window rule of Wave 14a; the 24,000-token code cap removed; the 10-object limit replaced by a size rule with a UI ceiling of about 50.

## Notes for later waves

- Wave 15 uses the part result of 33b.
- Wave 19 filters stored answers.
- Wave 20 keeps its own committed state and uses turns only.
- Wave 22 supplies digests as smaller units.
- Wave 29 needs turns that are never stored.
