# Wave 14 review: Local runtimes and the word index

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 14, Local runtimes and the word index: 14a (local runtimes, the context window) and 14b (the word index); COD-16 and COD-19 are new, changes to COD-06, COD-08, COD-09, COD-10, COD-11, COD-14, COD-18, SEC-02, SEC-06 and SEC-08 |
| **Release**   | 14a: 0.10.0. 14b: 0.13.0 (with Waves 13, 20, 22)                                                      |
| **Branches**  | `feat/w14a-local-runtimes`; for 14b `feat/w14b-word-index` (the index and `find`) and `feat/w14b-prompts` (BMO's prompts), in worktrees of their own |
| **Merges**    | 14a: PR #64, merge commit `8ea764b`, December 22, 2026. 14b, the index: PR #104, merge commit `15842156`, December 26, 2026. 14b, the prompts: PR #105, merge commit `0eacef06`, December 26, 2026 |
| **Size**      | planned M in two parts; built in two parts, the second in two pull requests                           |
| **Real runs** | BMO was available for both parts. 14b: one hand-off answered by a fresh agent, and `gemma3:1b` on a local Ollama ("How it was checked") |

## What was built

dp works well with an LLM on the person's own computer, and says how much of its context window a request takes (14a). dp finds pieces of files by the words of a question, without an LLM (14b): `find` shows pieces of the code, the docs and the attached files, and BMO's prompts get pieces of the code and the docs where code would be missing.

### 14a: Local runtimes and the context window

1. **The window.** `src/assistant/contextWindow.ts` (pure): the order of sources (typed, reported, table, "limit not set"), `KNOWN_WINDOWS`, the limits (`limitsFor`), the one refusal text and the suggested lower window. `tasks.ts` has `sizeRefusal`, the one size check for a run, a handoff written, the import handoff and the CLI. `importTasks.ts` (`fitInputs`) builds an import digest again, at most three passes (four since 0.10.0), until the prompt fits.
2. **The runtime.** `src/assistant/localRuntime.ts`: `reportedWindow` (`/api/show`, asked again for each preview and run) and `readRuntime` (window, loaded, GPU share from `/api/ps`).
3. **The direct backend** (`providerBackend.ts`): the provider `openai-compatible`; for Ollama `truncate: false`, `shift: false`, `num_ctx` from the estimate, one retry with twice the `num_ctx`, `keep_alive`; the refusal of an answer whose server read less than half of the prompt; "too long" replies told apart. `connectionTest.ts` tests the new provider.
4. **Settings** (`.dp/bmo.json`): `contextWindows`, `keepAliveSeconds`, and `openai-compatible` as a `provider`. The credential providers gain `openai-compatible`.
5. **Route:** `POST /api/bmo/runtime` (`bmo.settings`, project and hub).
6. **CLI:** `dp bmo set --context-window`, `--clear-context-window`, `--handoff-window`, `--clear-handoff-window`, `--keep-alive`, `--clear-keep-alive`, `--provider openai-compatible`; `dp bmo status --runtime`; `dp bmo run` shows the size line; `dp bmo eval` counts `too-large`.
7. **UI:** `ui/src/common/RequestSize.tsx` (the size line in the sheet and the chat), `ui/src/pages/BmoRuntimeFields.tsx` (the window field, **Check**), the address, model and key fields of the new provider, keep-alive, and the smaller of the two limits in the paste box.

### 14b: The word index and `find`

`src/assistant/retrieval/` (`files.ts`, `chunks.ts`, `query.ts`, `store.ts`, `search.ts`, `inFiles.ts`), `src/assistant/markdownSections.ts`, `src/core/nameWords.ts` and `src/core/privateFolder.ts`.

1. **An index of words.** A file is cut into pieces of at most 40 lines, at the definitions that the pattern reader finds, at the headings of a Markdown file, else at blank lines. The pieces are ranked by the words of a question (BM25). A name counts as a whole and by its parts, so `parseOrder` is found by "parse order" too, and words are found in their usual English endings. No LLM, no new dependency, no outbound call; the same files and words give the same order.
2. **`find` shows files.** After what it finds in the model, `find` lists up to 10 pieces of files under **In files**, each with its best line, and up to 5 attached files. A press opens the file at the line. It works with no LLM, in the BMO chat, in `GET /api/find` and in `dp find`.
3. **Only what this person may see.** Each search asks the file gate about each file again, and every number of the ranking is counted over what passed. A file that is closed or hidden changes neither the list nor its order. What is shown is read again and masked.
4. **The index on disk.** `dp find` stores it in `.dp/index/` (mode 0600, git-ignored), sealed with this computer's key, so an index that came with a folder is not used. `find` in the app writes nothing: it reads new files for at most 2 seconds, keeps what it learned in memory, says "Searched N of M files", and goes on from there the next time.

### 14b: Found code in BMO's prompts

`src/assistant/retrieval/forPrompt.ts`, `src/core/gitIgnored.ts` and `src/shared/foundWords.ts`.

1. **When dp searches.** dp plans a prompt as before. Only when code had to be left out or cut, or when a question names no object, it searches and plans once more. A prompt that holds all its code keeps its exact bytes.
2. **Where.** A question that names objects gets pieces of the code of those objects. One that names none, also on an open diagram, gets pieces of the whole code folder. At most 12 pieces, 3 of one file, and two of code for each one of the docs.
3. **For which tasks.** `ask` (the question), `explain` (what the object is called and says about itself) and `antipattern-review` (the text of the problems asked about; no docs).
4. **The search never adds a file that git ignores**, also below the code of a named object. Files that dp sends for a named object without a search are read as before, ignored or not. When git cannot say which files it ignores, nothing is searched.
5. **The preview says it.** Each piece is listed with its lines and the words that found it, and the page says that dp searched, or why it did not. When a search about an object found nothing, that is not mentioned. The prompt's hash covers the pieces, so what was shown is what is sent. The run log keeps path, lines and rank.
6. **A hand-off** keeps which pieces were found, so a change in another file does not make its reply unreadable.
7. **The index is stored** in `.dp/index/` by a preview, a run or a hand-off too, when the whole code folder of the main model was searched by a person who sees the whole project, and the server is not read-only.
8. **The evaluation** has eight new cases: a long file whose answer stands near its end for `explain`, `ask` and `antipattern-review`, and a question that names nothing, each with and without the search.

### Decisions and docs

COD-19 is new and says what holds for the word index. COD-06, COD-09, COD-10, COD-11, COD-14, COD-18, SEC-02 and SEC-08 are changed where the index touches them, and `docs/decisions-history.md` has a line for each. The security model in `docs/CONTRIBUTING.md` has two new parts, "The word index" and "Found code in a prompt". `docs/determinism.md`, `docs/architecture.md`, `docs/import-design.md`, `docs/product-vision.md` and the user guide are up to date. The manual test plan has rows MT-DRAFT-710 to 718. Stops 10 and 15 of the demo tour have a line each.

`docs/planned_features.md` does not get "embeddings on top of the word index": the measurement below shows questions that share no word with the code, but not that embeddings would help here.

### Public surface

**14a.** The route `POST /api/bmo/runtime` is new so the settings page can ask the runtime under `bmo.settings`. The `--provider` choice `openai-compatible` is the new provider. The flags `--context-window`, `--clear-context-window`, `--handoff-window`, `--clear-handoff-window`, `--keep-alive`, `--clear-keep-alive` and `--runtime` let a person do on the command line what the settings page does.

**14b.** No new route, command, flag, permission, exit code or `dp.*` key; `tests/fixtures/surface.json` is as it was. `GET /api/find`, `dp find --json` and the answer of `find` in `GET /api/bmo/command` have one more field, `files`; a line of that answer can have `head` or `note`. `dp find` exits 0 when only files match. `dp find`, and a preview, a run or a hand-off that searched the whole code folder, write `.dp/index/`. A preview has one more field, `search`, and its files have `first` and `found`. A case file of the evaluation can have `filesOf` and `search`.

**README:** one sentence in "Ask a question" says that BMO gets code that fits the question. Sentences around it are shorter, so that the page stays within its limit of 1,500 words. The pictures are as before.

## How it was checked

### 14a

- Unit tests: `tests/unit/bmo-window.test.ts`, `bmo-window-api.test.ts`, `bmo-small-window.test.ts`, `local-runtime.test.ts`, and new cases in `bmo-direct`, `bmo-providers`, `bmo-settings`, `bmo-command`, `bmo-eval-scorer`, `cli-bmo` and `credential-test`. Browser tests: `tests/browser/bmo-window.spec.ts`. The full `npm run ci` passed on 2026-12-22: 4,437 unit, API and CLI tests and 603 browser tests, `make-demo` left `demo/` unchanged. The canned evaluation scored all 152 answers as expected.
- Real run, measured on a local Ollama 0.40.23 with `gemma3:1b` on 2026-12-22: the results are in the U27 row of [manual-test-plan.md](../manual-test-plan.md).
- The `openai-compatible` provider was run for real only against Ollama's own `/v1`. No other local server was run. The Claude API and the OpenAI API were not called.

### 14b

- **Unit, API and CLI tests:** ten files `tests/unit/retrieval-*.test.ts` for the index and `find`, eight files `tests/unit/bmo-search-*.test.ts` for the prompts (which file covers what is in [tests/README.md](../../tests/README.md)), and new or extended cases in `code-search`, `cli-find-code`, `hub-code-everywhere` and the evaluation's files. **Browser tests:** `tests/browser/find-in-files.spec.ts` and `bmo-found.spec.ts`.
- **At size:** `tests/unit/scale.test.ts` has four time budgets for a generated code folder of 10,000 files (139 MB), of which a search reads the first 64 MB (4,618 files). Measured here: about 11 seconds for the first build (budget 26.5), 0.5 to 0.7 for a later look (1.3), 0.14 to 0.17 to read the stored index (0.35), about 0.06 for one ranking (0.25).
- **The full CI steps** passed on the final code of both pull requests. First: 10,678 unit, API, CLI and timed tests and 1,162 browser tests. Second: 10,906 unit, API, CLI and timed tests and 1,164 browser tests.
- **`dp bmo eval --canned`:** every canned answer scored as its kind says (234 answers, 47 cases). The eight new cases are among them: four, each with and without the search. They were not run against a cloud model.
- **BMO for real, on scratch copies of the demo.** BMO was available.
  - Hand-off (`scripts/bmo-handoff-gate.ts`), answered by a fresh agent that saw only the prompt: "How does the statement job tell the difference between money coming in and money going out, and where is that decided?" dp added three parts of files. All 7 statements were cited and held, also after another file of that folder had changed. The agent said that the place where it is decided was not in the prompt, and it was right: `parse_records.ts` decides it, and that file shares only the word "statement" with the question, in the name of its folder. An earlier question, about retries of the fraud check, was answered from the found parts in 5 cited statements.
  - `gemma3:1b` on a local Ollama: the previewed prompt was sent and answered in about 3 seconds. The answer repeated the question with a cite that did not hold, so dp showed no statement. This model is too small for more than a check that the way works.
- **By hand in the running app,** on a copy of the demo: rows MT-DRAFT-713 to 716 of the manual test plan and `find` in the chat. This found two small faults, both fixed: when a comment above a function was longer than a piece, the comment got the function's name in place of the function, and a later piece of a long function did not say that the function's name had found it. Row 714 was corrected too.

### What the search finds, measured

On this repository (1,678 files, 16,250 pieces), measured again on the final code. Two sets of questions in plain words, each with the file that holds the answer: 24 by the agent that built it, 40 by an agent that had not seen the ranking.

| `find` alone                                                      | The answer comes first | Among the first 5 | Among the first 12 |
| ----------------------------------------------------------------- | ---------------------- | ----------------- | ------------------ |
| 24 questions, before tuning                                       | 7                      | 19                | 22                 |
| 24 questions, as built                                            | 9                      | 19                | 23                 |
| 40 questions, before tuning                                       | 10                     | 18                | 25                 |
| 40 questions, as built                                            | 15                     | 23                | 27                 |

The 40 questions were used for tuning after the first measurement, so they are no longer blind. Tuned were the size of a piece, how much its length counts, the weight of a name, and the list of words that only ask.

In a real prompt of `ask` for the same 64 questions, none of which names an object, the file with the answer is among the pieces for 49 of them. Without the search it was none, since such a question got no code. A prompt grew from about 3,240 tokens to about 10,230.

The index of this repository takes about 4.5 seconds to make and 0.13 seconds to go through again, and has 10.9 MB in memory. One search takes about 7 ms.

### The reviews of 14b

**The index and `find` (first pull request).**

- **Security audit, then a second look:** no high finding. Two medium ones could hold the server: folding accents took quadratic time on long runs of combining marks, and a search had no limit on the work it does. Five were low. All are fixed. The last pass over the whole pull request found one more low one: an index in memory could be dropped while its search waited for its turn. Fixed.
- **Code review, `/code-review` at high, and a second look at the fixes:** files found only by two words read as one name (`web hook` for `webhook`) were dropped and took the places of others. The fix for plurals of acronyms made `where cacheTTLMs` miss `CACHE_TTL_MS`, a step back in a command that was already released. A search whose time was up could go on without an end, and full memory stopped a search at the first new file. A command that failed replaced a run that was still shown. All are fixed.
- **Tests by an agent of their own** found five more faults (for example a short end of a function that ranked before its first line). In 60 deliberate breaks of the code each was caught by a test.
- **Accessibility:** seven minor findings, all fixed: where the focus goes when a command starts, a reason in words while the chat waits, names for the file chips, and an attached file that a screen reader would have read out whole.

**Found code in prompts (second pull request).**

- **Security audit:** no high finding, one medium (one git command for each file held the server for seconds in a large folder) and seven low. All are fixed but one: whether a person may use a file picked on this computer (`bmo.settings`, with sign-in on) is asked before the search and not again after it, so a right taken away in those seconds still counts for that one request.
- **Code review:** seven findings, all fixed. The most serious: git reads a name such as `[id].ts` as a pattern, so an ignored file could count as tracked and go into a prompt.
- **Tests by an agent of their own** found five faults, all fixed: the technology of an object was never searched for, a hidden value was counted twice, a found part was given up for a section that had no room itself, and two smaller ones.
- **`/code-review` at high:** three findings, reproduced and fixed. **Include** on a section that the preview offers was refused, a document that a person had picked could be replaced by a short piece of it, and rules of an outer repository did not reach into a repository inside it.
- **The last security pass** over the whole pull request: six low findings, all fixed. The clearest: with the kept list of a hand-off, somebody else in the project could guess which files another person's question had found.
- **A last look at those fixes:** seven findings, all fixed. A document that a person had picked could still be pushed out by a section in which something was found, and the test for it passed without the fix. A part of a file could go in without the line that was found in it, and then still counted as found. The preview said "Only some" where everyone may read. `dp bmo run --as` did not ask the project's roles again after the search. The rest were a helper that nothing used and rules without a test. Each new test was seen to fail without its fix.

## Differences from the wave file

### 14a

- A window is also kept for the handoff and for a command, not only per model. The handoff's can be typed whatever the backend is, because the Import page and `dp scan --prompt` always write for the person's own agent.
- The reply reserve is not a setting. It is the lowest of the task's cap, `maxOutputTokens` (direct), the model's output cap and a quarter of the window, and is shown before a run, not on the settings page.
- The import digest is not computed from a formula. dp builds the prompt and cuts the digest until it fits.
- A known window takes the place of the budget refusal. The budget stays the most dp fills by itself.
- There is no separate `num_ctx` setting: the typed window is the cap. `num_ctx` itself is not in the preview or the run log; the window and the keep-alive are.
- The paste box shows the smaller of the chat app limit and the window's input limit; they are not one number.
- With no window the sheet says "limit not set" and where to type one; there is no other warning.
- `src/core/hosts.ts` did not change.
- The setup notes for each platform are in the [user guide](../user-guide.md#local-models), not in the README.
- Added: the check for a silently cut prompt, `truncate` and `shift`, the retry, `too-large` in the evaluation, and the connection test of the new provider.
- Added after the security review: another provider keeps neither the typed address nor the named credential (page and CLI), a test that sent a key to a typed address names it, and a server's texts are cleaned before `dp bmo run` and `dp bmo eval` print them.
- Added after the code review: with a small window a prompt never goes out without what it is about (code is cut to the room the window leaves, where a long file was left out whole; the first object a question names always goes in; a code task with no room for code is refused); the preview shows the refusal's own words (`tooLarge`); an answer cut off at the window's share for the reply says so; the evaluation tells a prompt it did not send from one the model's server refused or read only in part.
- Added after the final code review: the field and the flags for the handoff's own window; code left out for the intake's code budget is no longer blamed on the window.
- Added after the accessibility review: when the preview arrives the focus goes to the dialog, not to Send, so a held Enter sends nothing; a Send or **Write the files** that is off because the prompt is too large can still be reached and says why.

### 14b

1. **Two pull requests** for 14b: first the index and `find`, then the prompts.
2. **A question that names no object** searches the whole code folder (owner's answer 1 below). The wave file did not say what happens then.
3. **Files that git ignores** are left out of prompts (owner's answer 2 below). The wave file does not name them.
4. **dp searches only where code is missing.** The wave file adds pieces to every `ask`, `explain` and `antipattern-review`.
5. **Notes, decisions, roles, comments and library entries are not in this index.** `find` searches them as before (Wave 2), with an index of its own that is made at each search. Attached files are searched by `find` only, not for a prompt.
6. **No permission rule for making the index.** The wave file asks for `bmo.run`. Preview, run and hand-off need it already, and only they and `dp find` store the index.
7. **The figures k1 and b** are in the run log, not in the manifest of the prompt.
8. **The words are listed, not "found by search for …"**: the prompt says "found by search", and the preview adds the words ("found by search: retry, payment"). The rank is in the preview's data and in the run log, not on the page.
9. **A ranking of its own.** The wave file wanted Wave 2's BM25 module used again. That module is built in one go from a fixed list of texts, and its numbers count all of them. This index is brought up to date file by file, and its numbers count only what the person may see. The two share the list of small words and the figure k1.
10. **Stop and ask if:** none fired. No embeddings, no cloud call, no dependency, and every source has a path that can be filtered at each search.

## Limits and not verified

### 14a

- The cloud models in the table now have a known window, so their limits and preview hashes differ from 0.9.0.
- The estimate (bytes / 4) can be about 30% low.
- The check for a cut prompt misses small cuts: it looks for less than half.
- A small window can leave an import digest with almost no evidence.
- Only Ollama reports a window.
- A lower window is suggested only in the message text. After **Check**, the settings page says when the typed window is above the one Ollama reports.
- A window typed for a model or a command that is no longer chosen can only be removed by choosing it again or by editing `.dp/bmo.json`; at most 50 are kept.
- The preview hash covers the provider, host and model, as before this wave, and not the path of the address: two gateways on one host that differ only in the path have the same hash.
- The chat's 24,000-token code cap and 10-object limit were left to Wave 33, which removed them.
- The size of a prompt before optional items are dropped is not kept, and a handoff limit for one request could only lower the window (both noted for Wave 33).

### 14b

1. **It matches words, not meaning.** A question that shares no word with the code finds nothing. English endings only.
2. **Pieces are approximate** and can split a function.
3. **The seal hides nothing.** The masked words of the code lie in `.dp/index/` in plain form, also for a code folder outside the project, and those of a file that was deleted or closed since stay there until the index is stored again.
4. **The first question about a very large code folder waits** while the index is made. With no LLM connected, `find` in the browser makes its index in memory again after a restart, unless `dp find` or a preview stored one.
5. **Found pieces can push out a file** that dp chose by itself before, but only in a prompt where something was already left out, for its size or for the number of files.
6. **`check-decisions`, `propose-ratings`, `challenge`, `propose-key-code`, `explain` of a diagram and the imports** do not use the index.
7. **An object with the code path `.`** has no code of its own (COD-15), so nothing is searched for it.
8. **An attached file opens at its top,** not at the line that `find` names.
9. **Git's rules:** a file in a repository inside the code folder is left out when that repository or the one around it ignores it; a submodule has only its own rules. A code folder that is no repository itself gives no pieces when the one around it ignores all of it, and neither does one whose files are in more than 100 repositories.
10. **Acronyms:** `APIsList` is still split into "ap", "is" and "list", because `Is` and `As` before another word are words of their own (`URLAsString`).
11. **The measurement** was made on one repository, dp's own, and with questions written by agents.
12. **Not everything is searched.** One search looks at the first 50,000 files of the folder and reads at most 10,000 of them and 64 MB: code first, then documents, then tests and samples, then data. It says when such a limit cut it. Files over 256 KB (documents: 1 MB), lock files, minified files and binary files are left out, and no message says so.
13. **Not tried:** a cloud model, a real screen reader, Linux by hand.

## Notes for the release entry

### 14a (released in 0.10.0)

- **Added:** local servers that speak the OpenAI chat API; one context window per model, shown with the size of a request before a run; refusal of a prompt that does not fit; **Check** and `dp bmo status --runtime` for Ollama's window and GPU share; keep-alive for Ollama.
- **Changed:** Ollama is asked to refuse a prompt that is too long instead of cutting it; cloud models in dp's table have a window limit in place of the budget refusal.
- **Fixed:** a long prompt to Ollama is no longer cut or shifted without an error; choosing another provider no longer keeps the typed address, so a key cannot go to the old one.

### 14b

- **Added:** `find` also searches the files of the code folder and the attached files by the words in them, in the BMO chat and with `dp find`, with no LLM. Each line opens the file where it fits best.
- **Added:** when a question to BMO names no object, or an object's code does not fit into the prompt, dp finds the parts of the code that share words with the question and adds them. The preview lists each part and why it is there. This search never adds a file that git ignores.
- **Changed:** `dp find` exits 0 when only files match, and keeps an index in `.dp/index/`.
- **Changed:** a question that names no object now sends code, at most 12 parts, so its prompt is larger.

## Questions

No question is open. Two were asked during 14b, on December 26, 2026. The questions and answers as given:

1. **Question:** "When someone asks BMO a question in the chat, where may the new word index look for code to put into the prompt? Today a question that names no object sends no code at all. Whatever is chosen, only files BMO may open are searched, secrets are masked, and the preview lists every piece before anything is sent."
   - "Named: its code; none: all (Recommended)": "A question that names objects searches only the code paths of those objects, as today. A question that names none ("Where do we retry payments?") searches the whole code folder and adds at most 12 pieces, about 12,000 tokens at most. Such questions get real code to cite, but their prompts get larger and now hold code."
   - "Only code of named objects"
   - "Always the whole code folder"
   - **Answer:** "Named: its code; none: all (Recommended)"
2. **Question:** "When a question to BMO names no object, dp will search the whole code folder for pieces to send. Should that search leave out files that git ignores? dp does not look at .gitignore today: in this repository its code reader lists 11 such files, all in local/ […]. The preview lists every piece either way."
   - "Leave them out (Recommended)": "Files git ignores never go into a prompt through this search. The code of an object you name is read as today, and `find`, which only shows results on your screen, still finds them. Costs one quick git call per question (about 0.02 s here). In a folder without git, nothing changes."
   - "Search them too"
   - "Leave them out everywhere"
   - **Answer:** "Leave them out (Recommended)"

With the plan of 14b the owner also settled: two pull requests; that "Anyone" on a block of found code means that anyone may read the same text (SEC-08); that `dp find` writes `.dp/index/` and exits 0 when only files match; that found pieces may push out a file that is sent today, only where something is already left out for size; and that no route, flag or permission is new.

The wave covers two of the owner's requests, in their words: "Implement GPU acceleration for tasks such as LLMs or things where it is applicable with cuda/mps or commonly used things" and "What about allowing users to leverage a vector DB for faster processing of LLMs". The answers that settled it: "Make local runtimes first-class" (0.4 below) and "Do only the word indexing" (0.5).

### Questions, options and answers

The section of that name from the wave file, copied word for word (its headings one level lower):

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

#### 0.4 What can GPU acceleration speed up here?

**Short answer.** In dp, a GPU helps a lot with one kind of work only: running an LLM and computing embeddings. That work happens inside the model runtime, not in dp. Ollama, for example, uses Metal on Apple Silicon and CUDA on NVIDIA cards by itself [Training].

dp's own work is scanning files, import graphs, metrics, diffs and layout. That is branching graph work on small data, which a GPU doesn't speed up. Node also has no practical GPU path without native add-ons, and those would break the all-TypeScript, plain `npm install` setup.

**Facts**

- dp calls Ollama's `/api/chat` with `num_ctx` and `num_predict` only. It sends no GPU option (`src/assistant/providerBackend.ts:475-491`).
- Ollama's `/api/ps` lists the loaded models with `size` and `size_vram`, so the share on the GPU is `size_vram / size`.
  - There is no field that names the processor.
  - On some recent builds the number is reported too low.
  - Sources: docs.ollama.com/api/ps; ollama issues #8644, #19089, #19204.
- Diagram layout runs in the browser (`static/assets/diagram-layout.js`).

**Options**

| Option                              | Trade-off                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CUDA or MPS code inside dp          | Native add-ons per platform, to speed up work dp doesn't do. Not recommended                                                                                                                                                                                                                    |
| A model in the browser on WebGPU    | Large downloads, slower than a local runtime, a heavy dependency. Not now                                                                                                                                                                                                                       |
| **Make local runtimes first-class** | Show whether the model sits on the GPU. Offer bounded runtime settings (context size, how long a model stays loaded). Add a provider for local servers that speak the OpenAI chat API, loopback only by default as COD-08 pins hosts. Write setup notes per platform. **Recommended (Wave 14)** |

**Owner's thinking:** Make local runtimes first-class.

**Applied.** The third option, as recommended. No CUDA or MPS code in dp. Q14.4 is answered by this. The wave is not gated on an evaluation.

#### 0.5 What would a vector DB speed up?

**Short answer.** A vector DB doesn't make the LLM faster. It helps choose which pieces of code and docs go into a prompt when the words in a question don't match the names in the code. A smaller, better-chosen prompt is faster and cheaper, and that is the whole gain.

**Facts**

- dp chooses context by fixed rules today: the objects you name, their parents and neighbours, their code paths, and excerpts ranked by rules (`src/assistant/runTask.ts:375-474`, `src/assistant/codeExcerpts.ts:272-345`).
- There is no embedding or retrieval code in the repository.
- The server has three runtime dependencies (`package.json:39-43`).

**Trade-offs**

- **Embeddings need a model.**
  - A local one, through Ollama, keeps code on the machine.
  - A cloud embedding service would send the whole indexed codebase at once. The per-run preview and its hash can't show that (COD-03).
- **The index goes stale when code changes.** It must be rebuilt, and filtered by the current intake rules at every query.
- **Similar is not the same as evidence.** Retrieval only picks what BMO reads. Citations (Wave 1) still decide what counts.
- **A database server or a native extension adds install weight.** A flat file with exact cosine search in TypeScript is likely fast enough for tens of thousands of pieces [Proposal; to be measured].
- **A word index (BM25) needs no model and gives the same answer every time.** It works well on code, where names matter.

**Recommended (Wave 14, gated)**

- A word index first.
- Optional local embeddings, in a flat file under `.dp/index/`.
- No database server.
- Measured by Wave 30's cases.

**Owner's thinking:** Do only the word indexing.

**Applied.** The word index (BM25) only. Dropped from Wave 14: local embeddings, the flat vector file, fusion, and the embeddings call to Ollama. Nothing else changes: no database server, no cloud calls. Embeddings can come back later as their own task if Wave 30's measurement shows the word index misses what BMO needs. This also answers Q14.1 (go), Q14.2, Q14.3 and Q14.5.

#### ★Q14.1 The gate

**Recommended.** Build this wave only if an evaluation shows BMO missing context it needed, or if you say go.

**Owner's thinking:** Answered by 0.4 and 0.5: go, for local runtimes and the word index. No gate.

#### ★Q14.2 A vector DB, or a flat index?

**Recommended.** A flat index in `.dp/index/`, with no database server (see 0.5).

**Owner's thinking:** Answered by 0.5: only the word index. No vector file at all for now. The word index still lives in `.dp/index/`, with no database server.

#### ★Q14.3 Embeddings

**Recommended.** Local only (Ollama). Cloud embeddings would send the whole index past the preview.

**Owner's thinking:** Answered by 0.5: no embeddings, local or cloud, in this wave.

#### ★Q14.4 GPU

**Recommended.** No CUDA or MPS code in dp. Instead (see 0.4):

- local model servers;
- the GPU share as Ollama reports it;
- bounded runtime settings;
- setup notes.

**Owner's thinking:** Answered by 0.4: make local runtimes first-class, as recommended.

#### Q14.5 Word index first

**Recommended.** BM25 first. Add embeddings on top only if the evaluation shows they help.

**Owner's thinking:** Answered by 0.5: BM25 only. Embeddings are not planned.

### Context window rule

Copied from the wave file. The rule as it holds now is in COD-08, COD-09 and COD-16.

One rule, shared with [Wave 33](wave-33-review.md) (which builds the turns on it) and Wave 22 (the digest budget).

1. **Where the number comes from, in this order:** the value the person typed for the model; else the value read from a local runtime that reports it (checked against a real server before it is trusted, manual test plan U27); else a small table of known model ids shipped with dp (it goes stale and needs upkeep each release); else "limit not set" and a warning. A typed value always wins.
2. **One window per model.** It counts input plus reply. The reply reserve is a stated number (shown in the settings and the preview); the output cap and the headroom are shares of the window.
3. **When the window is known**, the digest budget is the smaller of the person's setting and (window − reply reserve − the measured fixed text − 10%). The pass budget (`runTokenLimit`) stays as a ceiling. The fixed 32,000-token headroom is only the fallback when no window is known. A known window replaces the fixed 150,000-token budget refusal.
4. **A run whose estimated size is above the window is split into turns that fit** (Wave 33: chat questions, imports of C2 and C3, label suggestions); any other run is refused, as is one piece that cannot be split. The refusal names the window, the estimate and what to narrow. The estimate is approximate and the message says so.
5. **No window known: no window limit.** The sheet shows "limit not set" beside the estimate, and the budget refusal of COD-08 stays. dp never claims a limit it does not know.
6. **If a provider still refuses a request as too long**, dp says so and suggests a lower window for that model.
7. **The window is part of the preview hash**, so what was shown is what is sent (COD-03).
8. **The chat-app copy-button limit is the same number.** The chat's 24,000-token code cap and the 10-object limit are removed in Wave 33 (the object limit becomes a size-only rule with a UI ceiling of about 50).

Record this in the decision entries it edits (COD-08 for the refusal and the sizes, COD-09 for the chat limits), as the current rule.

## Feedback

_(empty: for the owner)_
