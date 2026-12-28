# Wave 22 review: Digests for large codebases

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 22, Digests for large codebases; COD-13 is rewritten, changes to COD-03, COD-08, COD-09, COD-10, COD-14, SEC-02 and SEC-04 |
| **Release**   | 0.13.0 (with Waves 14b, 13, 20)                                                                       |
| **Branch**    | `feat/w22a-digests` (22a) and `feat/w22b-digest-summaries` (22b), in worktrees of their own           |
| **Merge**     | 22a: PR #110, merge commit `9b6d330e`, December 27, 2026. 22b: PR #111, merge commit `b7070c01`, December 27, 2026 |
| **Size**      | planned M to L; built as L: about 7,270 lines added in `src/`, `ui/src/` and `scripts/`, and 7,830 in `tests/` (both parts) |
| **Real runs** | BMO was available: two hand-offs answered by fresh agents, and `gemma3:1b` on a local Ollama ("How it was checked") |

## What was built

dp writes a short text on what the code of each container and component holds. It does so by fixed rules, with no LLM, and only when somebody asks. It remembers which files each text was made from, so it can say when one is out of date. BMO gets these texts with a question, so it knows something of the parts around the one that was asked about. BMO can also write a summary of a digest, which counts for the project once a person accepts it. The decision is COD-13 in [decisions.md](../decisions.md).

### 22a: the digests

`src/import/digests.ts` (building and judging them), `digestFacts.ts` (what a digest says; pure), `digestStore.ts` (the files), `digestText.ts` (what the commands print), `src/server/routes/digests.ts`, `src/shared/digestWords.ts`.

1. **One text for each part** (`<id>.md`) and a record (`<id>.json`) for each part with code of its own, in `architecture/import/digests/`, meant to be committed. A container whose code is all in its components has only the text. They hold: files by language, entry points, facts of the code scan, imports from other parts, names of definitions, and what dp did not read. Tests, samples, documents and data are only counted. `MAP.md` is the map of the whole code: folders, entry points, key code, which part imports which, and code that belongs to no part.
2. **A file belongs to the part with the longest code path above it.** So one changed file makes the digest of its part out of date, with the container around it and the map, and no other. Two parts with the same code path both have its files, so then both are out of date.
3. **States:** not built, up to date, out of date, names a closed path, cannot be read, not checked. They are worked out at each look, and a look writes nothing. dp never builds one again by itself.
4. **The same code, scan and model give the same bytes.** Names and key code are read from the model at each look, so a rename makes nothing out of date.
5. **What stays out:** what the project closes to BMO, what git ignores, and the project's own folders. Everything is masked. A digest that names a path which was closed later is neither shown nor sent until it is built again.
6. **Built on this computer:** a sealed list in `.dp/digests/built.json`. A digest that came with a clone is marked as such, on the page, in `dp digest status` and in a prompt.
7. **A bug fixed on the way (COD-03), older than this wave:** what the code scan had found in a path that was closed after the scan could still go into a prompt. It no longer does.

### 22b: digests in BMO's prompts

`src/assistant/digestPack.ts`, `runTask.ts`, `retrieval/forPrompt.ts`, `turns.ts`, `handoffBackend.ts`, `prompts.ts`.

8. **Which prompts:** `explain` of an object, `ask`, and each part of a question that is split. The object's own digest goes in, with those of up to 12 parts beside it. A question that names no object gets the map and the digests of the boxes on the diagram.
9. **How much:** at most 5% of the prompt, out of the room for code. The templates are `explain-object-digests@1`, `ask-digests@1` and `ask-part-digests@1`, used only when digests go in. Without them every prompt keeps its bytes and its hash.
10. **What can be cited:** a line of a digest that this computer built from the code and that is up to date. Nothing else of a digest has an ID to cite: not the map, not a summary, not a digest that is out of date or came with a clone.
11. **A written hand-off keeps which digests it holds** (`digests.json`, sealed), so its reply is still read when other code changed meanwhile.

### 22b: summaries

`src/import/digestSummaries.ts`, `src/assistant/digestKeep.ts`, the task `digest-summary` (`digest-summary@1`), `ui/src/pages/ImportDigest.tsx`.

12. **The task `digest-summary`,** the 15th of BMO's: 2 to 6 sentences on one container or component, with the usual preview, hash and cost. It is made only of a digest that is up to date and was built on this computer.
13. **The answer is a proposal,** sealed in `.dp/digests/proposed/`, on this computer only and in no other prompt. A person accepts or discards the very text they saw: when the proposal, or the accepted summary it would replace, changed meanwhile, dp refuses and shows what is there now.
14. **An accepted summary** is the file `<id>.summary.md`, with the name and the day. It goes into other prompts as text that cannot be cited, and says that an LLM wrote it.
15. **What is not kept:** an answer that looks as if it holds a secret, that names a closed path, that is longer than 1,500 characters or the same as the accepted summary, or whose digest changed meanwhile. The person sees it, with the reason. For this task a masked value cannot be sent unmasked.

### 22b: the page and the commands

16. **The section Digests of the code** on the Import code page (`ui/src/pages/ImportDigests.tsx`): how many are up to date, one button that builds what is out of date, not built or names a closed path, another that builds all again, the text of each digest, **Summarise with BMO…**, **Accept**, **Discard**, **Remove…** and **Next**, which goes to the next part and sends nothing by itself. The readiness report says how many digests are out of date.
17. **`dp digest accept` and `discard`** show the summary and ask; without a terminal they print the command that does it. **`dp digest build --summary`** shows what BMO would get, and `--yes-send` sends it.
18. **`dp context --write`** (`src/assistant/contextFile.ts`) writes the main model as one Markdown file for coding agents, by default `architecture/CONTEXT.md`: the parts with where their code is and their key code, who uses what, and the accepted decisions. dp writes over a file only when it wrote it and nobody changed it since.

### Another older bug, fixed in 22b (SEC-04)

A person whose account, or whose access to the project, was taken away while BMO answered still got the answer. Now they do not.

### The demo and the docs

The demo ships no digests: stop 36 of the tour builds them, changes a file and asks a question. The user guide has the parts [Digests of the code](../user-guide.md#digests-of-the-code) and [A file for coding agents](../user-guide.md#a-file-for-coding-agents); `docs/determinism.md` has six rows, the security model in `docs/CONTRIBUTING.md` the parts "Digests of the code" and "The context file", and the manual test plan the rows MT-DRAFT-735 to 758. Section 7 of [import-design.md](../import-design.md) says what of its methods 9 and 10 is built. BMO's evaluation has four new cases, two for `digest-summary` and one each for `explain` and `ask`, and a case has digests only with `"digests": true`.

### Public surface

- **Four routes:** `GET /api/digests` and `GET /api/digests/:id` (`open`), `POST /api/digests/build` (`import`), `POST /api/digests/:id/summary` (`edit`, always about main). All four are refused to a role with a "Cannot see" list.
- **The command `dp digest`** with `build`, `status`, `accept` and `discard`, exit 0, 1 (refused, or nothing could be done) and 2 (no model). They let a team build digests in a script, look at them in CI and decide about a summary without the page.
- **`dp context --write [FILE]`,** exit 0, 1 and 2. The argument of `dp context` is optional now, because the file is about the whole model; without `--write` the command still needs it.
- **BMO's task `digest-summary`** in `dp bmo run` and in `dp bmo eval --task`.
- No new permission, no new `dp.*` key, no change of `workspace.json` or `designperspectives.json`.

**README:** one sentence in "Start from the code you have" says that dp can sum up each part's code and say when it changed since. Five other sentences of the page are shorter, so that it stays within its limit of 1,500 words. No picture shows a screen that changed.

## How it was checked

- **CI.** The full CI steps, run on this computer, passed on the last commit of 22b that changes code (`1c74861c`): 11,056 unit, API and command-line tests and 1,241 browser tests, with no failure. Only this file changed after it.
- **Tests.** `tests/TESTS.csv` went from 9,484 tests to 9,848. New: 15 unit test files (`tests/unit/digest-*.test.ts`, `digests-text.test.ts`, `cli-digest.test.ts`, `cli-digest-summary.test.ts`, `context-file.test.ts`, `cli-context-write.test.ts` and `bmo-facts-closed.test.ts`) and four in the browser (`tests/browser/digests.spec.ts`, `digest-summaries.spec.ts`, `digest-meanwhile.spec.ts` and `bmo-preview-wait.spec.ts`). Which file covers what is in [tests/README.md](../../tests/README.md). Agents that had not written the code wrote part of them. They took the rules out one at a time, and nearly every time a test failed.
  - Older projects open and save as before, byte for byte (`tests/unit/compat.test.ts`).
  - The hashes of the prompts of `explain`, `ask` and `challenge` (`tests/unit/bmo-review-other-tasks.test.ts`) are the same as before the wave. A reviewer also compared 480 requests before 22a with the first state of 22b, before the review fixes. Without digests on disk all gave the same bytes (25 of them the same refusal). So did 472 for a role with a "Cannot see" list with digests on disk (87 of them the same refusal).
- **Speed,** measured on a shared machine (12 cores, macOS), on made-up code folders in git: 3,000 files in 60 parts (25 MB of code), and 20,000 files in 300 parts (161 MB).
  - **Building:** 3.4 seconds and 19 to 20 seconds, with at most about 520 MB of memory. A look at all digests takes 0.2 and 1.3 seconds once dp has read the files. After a start of the server a look stops reading after 2 seconds and says which digests it did not check, and the next look goes on: for 20,000 files that takes 7 looks.
  - **Prompts, once dp has read the files:** digests add about 0.1 seconds to a question about one object at 3,000 files, and 0.1 to 0.5 at 20,000.
  - **The first question after a start** is slower. About one object it takes 0.8 seconds instead of about 0.25 at 3,000 files, and 2.2 to 4.9 instead of 0.3 to 0.4 at 20,000. One that names no object takes about 21 seconds at 20,000 files instead of 5.5, and about 3 afterwards instead of 0.9. The page says why it waits; the command line does not.
  - **Other requests** wait at most 0.12 seconds for one look or one **Explain**, and up to about 0.35 for a question about one object, with digests or without. Looks of several people run one after the other: they no longer hold everybody else up together, but the last person waits for those before.
  - **`dp context --write`:** 0.5 seconds for a model of 5,000 elements and 20,000 relationships.
- **By hand,** on scratch copies of the demo: 
  - stop 36 of the tour, step by step in the running app, by an agent that had not written the code;
  - on the command line: `dp digest build` twice with the same bytes, one changed file that made its component, the container around it and the map out of date and nothing else, `--summary` with a reply written by hand, `accept` without a terminal and with `--yes`, and the accepted summary in a question about a neighbour;
  - `dp context --write` twice, and again after somebody had changed the file, which dp then left alone; `dp check`; a static export, which holds no digest and no summary;
  - in the running app: build, a changed file, the two digests that were out of date by then, build again, a summary through the hand-off with a reply written by hand, **Accept** and **Next**, with no error in the browser's console.

### BMO

- **`dp bmo eval --canned`:** all 258 answers in 51 cases scored as their kind says.
- **Hand-off,** answered by fresh agents that saw only the prompt and its schema: a summary of the Payments Service, with 5 of 5 statements cited, was kept as a proposal. A question about the Record Parser, with 7 of 7 statements cited, was read back after the code of a part beside it had changed.
- **Local, with Ollama and `gemma3:1b`:** an explanation with digests was sent (4,721 tokens). Of its three statements dp held back two and showed one, marked as general (without a source). A question with digests got nine statements whose quotes are not in what they cite; dp showed none of them. A summary was cut off at the output limit, and dp kept nothing and said so. This model is too small for more than a check that the way works.

### The reviews

1. **Before the build:** the `architect-reviewer` and the `security-auditor` agent read the design against the settled decisions and the code. The owner approved the plan with their points worked in.
2. **22a, first code review** (`code-reviewer`): four important findings and three small ones, all fixed. The worst: moving the last code file of a part blocked its digest and the map for good, and a new file could be missed, so that a digest said "up to date".
3. **22a, security review** (`security-auditor`): no high finding, four medium ones and six low ones. The medium ones are fixed, except that facts of a code scan that came with a clone still go into a digest, where BMO cannot cite them. The worst: a folder that somebody had filled on purpose with thousands of files could hold the server at each look.
4. **22a, second look at the fixes:** two important faults that the fixes had brought in, and five smaller ones, all fixed. A submodule that was not fetched emptied a good digest, and dp took its own text for a stranger's after a merge conflict.
5. **22b, code reviews** (two, one for prompts and one for summaries and the context file): the prompts had nine findings, the summaries and the file five. All are fixed. The worst: on a large project the prompt depended on how far dp had read, so a run was refused as "not the one that was shown"; and a late **Discard** removed a summary that somebody else had just accepted.
6. **22b, security audit:** no high and no medium finding, nine low ones. All low ones are fixed or are a limit below; one of them is the older bug above.
7. **22b, second look at the fixes and the commands:** three low findings and five nits. All are fixed but one, which is limit 14.
8. **The page** (a reviewer in the running app): three important findings and nine smaller ones, all fixed with tests but one, which is limit 16 below. A double click on **Accept** could accept a text that nobody had read, and the sheet could replace an accepted summary without saying so.
9. **Accessibility check** (`accessibility-tester`): ten findings, all fixed. Four were about focus that was lost or a refusal that was not read out; the others about old messages, a missing reason, a button's name, the order of headings and text that ran out of its box.
10. **Docs against the code** (`docs-drift-editor`), which also found that `dp digest status` did not say what was not built on this computer. It does now.
11. **Speed** (`performance-engineer`, once for each part): see "Speed" above.
12. **Last code review** (`/code-review`, high): two findings in the server code, both fixed, with tests. A question that did not fit with a digest that somebody had put back from the list of what was left out was refused with a wrong reason, and `GET /api/context` asked for the rights again only when a digest had come back. On the page it found one, also fixed with a test: a build that ended while a summary was being accepted could show it as waiting again.
13. **Last security review** (on the server code of 22b): nothing to fix.
14. **The claims of this file** were checked against the code by an agent that had written none of it: 16 sentences were corrected. It also found that a context file written below an object's code path went into prompts as code. It no longer does, with a test.
15. **A look at the fixes of the last reviews** (`code-reviewer`): two important findings, both fixed with tests that failed before, and a third that could not be brought about. A split question whose only item put back was a digest could not be stored, and a part of one could be refused as too large because of that digest.

## Differences from the wave file

1. **Digests add to a prompt.** The wave file has them in place of the neighbours' code. dp never sent that code, so there was nothing to replace, and a digest saves no tokens (the owner's answer below).
2. **A role with a "Cannot see" list gets no digests,** as with the facts of the code scan. The wave file gave the files to everybody, because they hold only facts about code; but names and folders of a hidden part are such facts.
3. **No `index.json`:** each digest has a record of its own. One file for all would be large, and two people who build different parts would conflict in it.
4. **One mark, "accepted",** and no `dp digest verify` (the owner's answer below).
5. **Containers and components of the model only,** none for candidates of a scan (the owner's answer below), and so no `--level c1`: `MAP.md` is the text about the whole system.
6. **Import prompts get no digests.** An import needs the facts of the scan as evidence, and a digest is none.
7. **The demo ships no digests,** so its prompts and tests stay as they were.
8. **An accepted summary does not become a description or a note** by way of a draft. The plan named this as the first thing to drop.
9. **The digests are never in a static export.** The wave file counts them to `import-review`, which `dp export html` refuses for now.
10. **The files of a digest are not checked with the hash of the file's bytes,** but with that of its masked text, so a committed digest gives away no hash of a secret.
11. **Keeping a summary needs `import` beside `bmo.run`,** and a server that is not read-only. The wave file asks for `bmo.run` only. Without it the answer is shown and not kept.
12. **An accepted summary has no sources in it.** The wave file wants it to cite the files it used. The sources are checked and shown with the answer; what is kept is plain text.
13. **`dp context --write` is made from the model only,** not from digests, and is stricter: it goes by a hash of the whole file, and refuses a place in the project when another role sees less.
14. **A digest says what its part imports,** not who imports it (limit 1).
15. **Stop and ask if:** none fired.

## Limits and not verified

### What a digest does not say

1. **Who imports a part's code** stands only in the map, not in the digest of that part, and a question that names an object gets no map. So BMO can ask back which parts use it.
2. **A changed import from outside a part** shows in the map, not in the digest of the part.
3. **Definitions and imports are found by pattern,** so some are missing (COD-06).
4. **At most 50,000 files** in all code paths together, 5,000 named files, 200 imports and 40 files with definitions in one record. What is beyond is counted, or the build is refused in words.
5. **A file over 1 MB** that changes and keeps its size is not noticed.
6. **When the whole code folder has more than 50,000 files,** a code path inside another one can get an empty digest, if it lies in a folder that dp does not list, such as `build/`.
7. **Counts of a folder found by the scan** include files that git ignores, until the next scan.

### Trust and closed files

8. **Closing a path does not take it out of digests in git's history.** Close it before you build and commit. The text on the disk stays too, until the next build, but dp neither shows nor sends it. An accepted summary that names the path stays until somebody removes it; since 0.13.0 dp says so and offers that.
9. **A digest that came with a clone can say what its author liked.** dp says that it was not built here, and cannot say whether it is right until somebody builds it again. In the same way the name in an accepted summary is no proof. A project that you copied or moved has to be built again too, before BMO can cite a digest or sum it up.
10. **`architecture/CONTEXT.md` goes out of date,** and dp does not say so. It also outlives a "Cannot see" list that is made later: delete it, or write it again. When the lists of two roles hide different things, the file cannot be in the project for either.
11. **The facts that dp puts into import prompts** still name files that the file rules close by their name (such as `.env`), on purpose, as "left out". This is older than the wave.

### BMO

12. **A person cannot take a single digest out of a prompt.** The preview says which went in. A question in a draft gets the digests of main, and one about an older version gets none.
13. **Who accepts a summary later sees no sources,** only who asked for it, when, and the digest beside it.
14. **A question that is split when it does not fit with digests** is planned without them, and each part tries again with them when it is previewed. A part can then hold a little less code than planned; its preview names what was left out.
15. **`digest-summary` was tried** with a hand-off and with a very small local model, not with a strong one.

### The page

16. **With a draft or an older version on screen** the page does not notice every change of main by itself. **Look again** does.
17. **A list that is open** shows the state of the last look: a file that changes meanwhile shows with the next one, or when BMO is asked.
18. **Accept, Discard and Remove wait one second** after a summary appears, so that the second press of a double click decides nothing.

**Not tried:** a real screen reader, forced colours, Firefox and Safari for the new page parts, Linux by hand, the command backend from the page, a real repository of thousands of files in the running app (row 756 of the test plan), a coding agent that reads `architecture/CONTEXT.md` (755), and a strong LLM (757).

The rows for the [manual test plan](../manual-test-plan.md) are there: MT-DRAFT-735 to 758, and a part about digests in its section 31.

## Notes for the release entry

- **Added:** digests of the code: a short text on the code of each container and component, made with no LLM, on the Import code page and with `dp digest build`. dp says which are out of date and never builds one by itself.
- **Added:** BMO gets the digests of the parts around a question, when a team has built them.
- **Added:** BMO can write a summary of a digest. It counts for the project once a person accepts it.
- **Added:** `dp context --write`: the model as one Markdown file for coding agents.
- **Fixed:** what the code scan had found in a path that was closed after the scan could still go into a prompt of BMO.
- **Fixed:** a person whose account or access was taken away while BMO answered still got the answer.

## Questions

**None is open.** Four questions were asked before the build, on December 27, 2026. The questions and the answers as given:

- **Question:** "Wave 22 (digests: short summaries of each container and component, built from the code). The brief says digests replace the neighbours' code in BMO's prompts, but dp sends only the code of the objects you name today. So digests would add what a prompt lacks: a short picture of the parts around it. When should they go in?"
  - "Whenever they exist (Recommended)": "Once built, digests of the parts around the object go into explain and ask by themselves, within 5% of the prompt's size. The preview lists them. Prompts are unchanged in a project with no digests."
  - "Only when code was left out": "Digests go in only when the prompt is too small for all the code, as the word search does. Smaller prompts, but an answer about a small part still knows nothing of what is around it."
  - "Only when I tick a box": "Each preview offers "Add digests". Most control, but easy to forget, so most answers would not benefit."
  - **Answer:** "Whenever they exist (Recommended)"
- **Question:** "The brief also wants digests for things the scan found that are not in the model yet. Their IDs change once they are imported, and before an import BMO already gets the scan's facts and ranked code. Should this wave include them?"
  - "Model parts only (Recommended)": "Digests for containers and components in the model, plus one map of the system. Simpler, and nothing has to be renamed or thrown away after an import."
  - "Also for scan candidates": "As the brief says. Could help the first import of a very large repository, but adds a second kind of ID, a move after each import, and more to test."
  - **Answer:** "Model parts only (Recommended)"
- **Question:** "BMO can write a summary for each digest, which needs an LLM. With 40 components that is 40 requests. How should they be confirmed?"
  - "One at a time, with Next (Recommended)": "Each summary has its own preview, size and cost, and a "Next" button leads to the next part. Keeps today's rule that nothing confirms several requests at once (COD-08)."
  - "One confirm for a chosen list": "You pick parts, see every prompt and the total cost, and confirm once. Much faster for a large system, but changes the COD-08 rule for this task."
  - **Answer:** "One at a time, with Next (Recommended)"
- **Question:** "The brief gives BMO's summaries two marks a person can set: "accepted" and "verified". But your decision COD-03 says one click accepts something and never makes it "verified"; that word is only for what dp could check itself. Which should Wave 22 follow?"
  - "Only "accepted" (Recommended)": "One mark, with the name and the date: "Accepted by Sam on December 27". Follows COD-03, so "verified" keeps one meaning everywhere. dp digest verify is dropped."
  - "Accepted and "checked by a person"": "Two marks, the second in other words: someone compared the summary with the code. Tells readers more, at the cost of one more state, command and button."
  - "Accepted and verified, as the brief says": "Keeps the brief. COD-03 has to be changed, because "verified" would then also mean that a person said so."
  - **Answer:** "Only "accepted" (Recommended)"

The wave file has no section "Questions, options and answers".

## Feedback

_(empty: for the owner)_
