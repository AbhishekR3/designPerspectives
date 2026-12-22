# Wave 5 review: Code search, key code and one pattern reader

|                   |                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 5, Code search, key code and one pattern-table code reader (5a: code search, key code and the file gate; 5b: one pattern reader for every language, COD-06) |
| **Release**       | 0.10.0 (with Waves 14a, 33, 15), as the wave file gives it |
| **Branch**        | 5a: `feat/w05a-code-search-key-code`. 5b: `feat/w05b-pattern-reader` |
| **Merge**         | 5a: PR #59, merge commit `f861186`, December 21, 2026. 5b: PR #61, merge commit `f451c43`, December 22, 2026 |
| **Size**          | planned L (5a, 5b); built L for each part. 5a: 112 files, about 7,900 lines added. 5b: 181 files, about 21,600 lines added and 2,500 removed (9,300 added in `src/` and `ui/src/`, 11,200 in `tests/`) |
| **Real runs**     | `resolve-imports` twice on a scratch copy of the demo: through the hand-off with a fresh agent (one row checked and right), and with a small local model (nothing cited, nothing shown). 5a's runs are under "How it was checked" |

## What was built

### 5a: what was built

1. **Key code on an element** (COD-15). `dp.code.key` holds at most 12 `{path, name?, line?, note?}` (`KEY_CODE_MAX`).
   - `cleanKeyCode` and `storedKeyCode` are in `modelEdits.ts`. The path is clean, relative, inside the element's code paths and not hidden; a code path `.` covers every file; the name passes `isKeyCodeName`; a path or note with a line break, a control character or a direction character is refused; the note is one line. `storedKeyCode` reads a stored list no further than its first 12 entries and drops a stored name that is not a key code name, so a hand-edited list cannot make a check read one file thousands of times.
   - It has a diff label ("Key code", `diff.ts`), and a `dp diff` cell lists the entries joined by "; " with the note in quotes.
   - `--without keycode` in `dp export html` leaves it out.
2. **One file gate.** `src/assistant/fileGate.ts` holds `fileGate` (BMO's gate, moved out of `runTask.ts`), `searchGate` (the same rules as a `CodeGate` for core), `projectCodeGate` (for `dp check`) and `ownFolderTest`. A file is allowed only when BMO's gate would open it. Search and key code mask a text with `redactText`, which is strict: no "send as it is", no "not a secret" list.
3. **Code search** (COD-06). `src/core/codeSearch.ts`: three labelled tiers (whole name, other naming style for name-like queries, part of a longer name from 3 characters), the order, the caps and the honest cut texts. Every number of a result comes from the masked text. A listed name that `cleanRel` would change (a space at either end, a backslash) is neither read nor counted (`readGated`), since the gate judges the cleaned path. The code source gained `files()` and `readMany()` (`codeFiles.ts`): the code folder walks each real folder once and a git version lists with one `ls-tree` and reads with one `cat-file --batch`.
4. **The surfaces of search.** `where <name>` in BMO (a command only with one name-like word; with an LLM on, `/where NAME`), `dp find <words> --code [--scope ID] [--limit N] [--json]` and `GET /api/code/search?q=&scope=&limit=` (`open`). A scope element with no code paths is refused with the reason (`noCodeToSearch`), since it has no code to search. The static export has no search.
5. **Key code checks, hints and `dp check`.** `src/core/keyCode.ts`: `checkKeyCode` (ok, moved, file-missing, name-missing, not-checked, outside-paths), `keyCodeHints` (up to 5 files; name, folder, used or longest), `keyCodeResponse`, `keyCodeListText` (key code in words for `dp diff` and the coding plan), and `GET /api/code/key?owner=` (`open`), which gives the hints only with `hints=1`. `KEY_CODE_RULES` holds the rule IDs for Wave 6. `dp check` warns for file-missing, name-missing and outside-paths, and gives an information line for a moved name and one "Key code was not checked: ..." when the code cannot be read through the gate.
6. **The UI.** The Key code section of the element panel (`ui/src/panels/KeyCodeSection.tsx`, `keyCodeText.ts`): chips that open the file at the line, search with Pin on a line or on a whole file, Pin one of the element's files, **Suggest files** (dp's suggestions, made only when pressed), the checks, and Propose with BMO. An element with no code paths has no search, only a line that says to add its code paths first. Search, Pin and the suggestions are for a person who may edit the element. The BMO sheet shows the proposed rows; the chat's hint line lists `/where NAME`. A static export shows the stored rows as text and requests nothing.
7. **BMO proposes key code.** The task `propose-key-code` (template `propose-key-code@1`, `src/assistant/keyCodeProposals.ts`, `tasks.ts`, `prompts.ts`): the answer is cited statements; dp turns each file cite into a row and verifies it against the code that was sent, and only a verified row can be pinned. The same rows come from a handoff answer. `dp bmo run propose-key-code` prints the checked rows on standard output and the rest, with why, on standard error. `dp bmo eval` has two cases (`payments-controller`, `currency-converter`) with canned answers.
8. **The project's own folders are not code** (owner answer 5, SEC-02). `ownFolders` (`core/project.ts`), `hideFolders` and `hiddenBy` (`core/codeView.ts`) and `ownFolderTest` give one rule to the tree, `GET /api/code/file` and `/files`, the code diagram, search, key code, BMO's gate and code excerpts, the import digest, the import scan (`ScanOptions.own`: a link into them under another name is skipped as "the project's own folders"; the model folder itself stays an "ignored folder" by its name, so the evidence of a tree with no such link is unchanged), `POST /api/code/open-local` and the coding plan's progress check, on disk, in a draft and at a git version, by real path. BMO's gate also refuses every file when the intake or the ignore file is there but cannot be read.
9. **Cross-site and same-site reads are refused** (owner answer 4, SEC-01). A `GET` or `HEAD` to `/api/*` with `Sec-Fetch-Site` of `cross-site` or `same-site` gets 403 "Cross-site requests are not allowed."; `same-origin`, `none` and no header pass.
10. **Text printed to a terminal is safe** (COD-03, COD-14). `terminalSafe` and `terminalLine` (`util.ts`) show control characters, C1, U+2028, U+2029 and direction marks as spaces in the text output of `dp bmo run`, `dp find`, `dp help`, `dp context` and `dp check`. `--json` is exact.
11. **Speed.** `withRealpathMemo` (`util.ts`) asks the disk once per real path during one search, one key-code call or one response; a read of a file's bytes resolves its path again (`realFresh`). The listing leaves the own folders out as it walks (`FileListOptions.skip`). `trimSlashes` and `trimEndSlashes` replace slash-trimming patterns that were quadratic on a long run of slashes.
12. **The demo.** Key code pinned on three components, the tour's stops 3, 8, 10 and 15 (`demo/README.md`), and the description of the demo model names the tour that exists. `demo/` was regenerated.
13. **Tests.** New files: `tests/unit/code-search.test.ts`, `code-search-gate.test.ts`, `find-code-route.test.ts`, `cli-find-code.test.ts`, `where-command.test.ts`, `key-code.test.ts`, `key-code-checks.test.ts`, `key-code-route.test.ts`, `key-code-ui.test.ts`, `bmo-propose-key-code.test.ts`, `own-folders-hidden.test.ts`, `realpath-memo.test.ts`, `cross-site-get.test.ts` and `tests/browser/key-code.spec.ts`; more cases in `scale.test.ts`, `cli-check-diff.test.ts`, `cli-bmo.test.ts`, `bmo-core.test.ts`, `bmo-api.test.ts`, `planned-code.test.ts`, `code-open-local.test.ts`, `linear-text-cleaning.test.ts` and `tests/browser/export.spec.ts`. The surface snapshot has the two routes, `dp.code.key`, `--code`, `--scope` and `--limit` of `dp find`, and the task `propose-key-code`.

### 5b: one pattern reader for every language (COD-06)

One engine reads imports and definitions (functions, classes, methods) from a table of patterns. The earlier readers for Python and for JavaScript and TypeScript are removed.

1. **A language is data.** `src/core/languagePacks/` holds 12 packs for 14 languages: Python, JavaScript and TypeScript (one pack), Java, Kotlin, Scala, C#, Go, Rust, C and C++ (one pack), Ruby and PHP, and Swift. Swift gives definitions only: its imports name modules, not files.
   - A pack holds the file extensions, the marks of comments and strings, the patterns, where an import leads, hints for entry points, and names of test folders and files. The format, and the check that its patterns are safe, are in `codePatterns.ts`.
   - `fileTypes.ts` is the one table from a file's extension to its language. It replaces two lists that could differ.
2. **Masking** (`codeMask.ts`). One pass turns comments into spaces and the content of strings into dots, so a pattern never reads what only looks like code. The text keeps its length, so line numbers stay right. Strings with code in them (`${...}`), heredocs, raw strings and regular expression literals are described in the pack.
3. **Reading** (`codeReader.ts`). A pattern runs where a statement can start: at the start of a line, or behind a separator such as `;`. Only a call that imports (`require("x")`, `import("x")`) counts anywhere in a line. Brackets are jumped, so what stands inside keeps its own lines. A definition ends with its body.
4. **Bounds, because the code is not trusted.** Lines over 2,000 characters are not read; a file gives at most 2,000 imports; a text that needs more than 20 steps a character is given up and told as not read.
5. **Three tests keep it so:** the engine names no language, a pack is data only, and every pattern takes time linear in a line made to slow it down.

### 5b: where an import leads

`codeResolve.ts` leads the text of an import to files; `importReader.ts` does it for one code source and one request, and reads each file once.

- **The order:**
  1. a path from the importing file (`./x.js` also finds `x.ts`);
  2. nowhere, for a text the language marks as a library;
  3. the project files that say how a project's own imports start (`go.mod`, `Cargo.toml`, `composer.json`, .NET project files);
  4. the code folder, the importing file's folder and the folders above it, each also with the language's usual source folders;
  5. the end of any file's path, for a text of two or more parts;
  6. the same without the last part, then without the last two, for something inside a file.
- **One file is a line. Several are unclear:** dp lists the import with the files it matches (at most 20 of them) and draws no line. None is a library. "Several" is judged against every code file, not only those of the two elements.
- **An import of a folder** gives a line to each of its first 20 files and counts once in the scan. The files past the 20th count as imported too wherever dp asks whether one element's code imports another's.
- **Who uses it:** the code diagram, the scan's lines between components, the unmapped-code warning, the coding plan, `dp diff`, the import checks and the import review.
- **"No import found" is now a fact only when dp could have found one.** The import review makes no check, the import check gives no warning and the coding plan says to check by hand when a file could not be read, a limit left something out, or an unclear import could be the one. All three look at up to 5,000 files of each element; it was 60.
- **One sentence says how far to trust it,** in the code diagram, the highlighted file, the Import page and the coding plan: "Found by pattern. Imports built at run time, injected dependencies and generated code are not seen."

### 5b: the scan and the project files it reads (COD-02)

- **`evidence.json` is version 2.** It names the version of the patterns that made it, the languages of each component folder, and the imports that match several files (the count and the first 20). A version 1 file is still read, and the Import page says to scan again.
- **Lines between components** now come from every language with import patterns.
- **More project files** (`src/import/manifests.ts`): `Cargo.toml`, `Gemfile`, `composer.json`, .NET project files, `pom.xml`, and Gradle build files with their version catalog. A value built from a variable is left out. `knownServices.ts` knows the package names of the listed services in these ecosystems.
- **A Maven or Gradle module is a container candidate** when it is packaged as a war, names a main class, or holds a file with a main method or a Spring Boot class. Any other module is a library.
- **A new limit, `component-depth`:** the scan says how many folders with source files lie deeper than `componentDepth` allows, and which setting to raise.
- **The text of an import is stored** only when it is at most 200 characters and holds no address, no `@` and no secret value.
- `src/import/globs.ts` holds the glob helpers, which moved out of `scan.ts` unchanged.

### 5b: search, key code and files per language (COD-06, COD-15)

- **Search lists definitions first.** A hit that looks like the definition of the name is marked "looks like a definition", is always among the lines shown, and puts its file first.
- **The key code check goes by the definition.** ok means the pinned line is a definition of the name; moved names the nearest one ("Defined at line N (pinned at line M)."). For `A.b`, a definition inside `A` wins. Where dp finds no definition it looks for the name, as in 5a.
- **A new hint, `entry`:** the file looks like an entry point (a main method, a script, a web server). A test file is never suggested as the longest.
- **Files per language** in the Key code section, counted from the names of the first 2,000 files that BMO may read.

### 5b: whole files with highlights in backtracking (COD-04)

- **Each code file of a step can be opened whole** (`ui/src/inspect/CodeLines.tsx`). It is read when it is opened. Beside the lines stands what is marked, in words:
  - **Pinned:** what the key code of the step's element names in this file.
  - **Changed:** the lines that differ from the text before the time window (`src/core/changedLines.ts`).
  - **Used by step N:** a function or class that a file of another step imports and names.
- **Previous** and **Next** go through the highlights, and a function's chip jumps to it.
- **Pin and Unpin** change the key code of the step's element, where its code paths cover the file and the person may edit it. Undo works in the open view.
- **It shows the version chosen.** In a draft, a planned edit counts as changed. At a git version, history ends at that commit and today's files are not asked.
- **Names are looked for in the masked text,** so a highlight cannot confirm a guess of a value that dp hides.

### 5b: the code diagram's file toggle (COD-05)

- **"Only files on a line to another element"** in the code diagram's panel hides the other files on screen. No box moves and the model does not change. The panel says how many files are shown, and a notice on the diagram brings the hidden ones back.
- The choice is kept in the browser per project, person and diagram. When no file is on such a line, the box is off and says why. It is not offered on a relationship's code diagram or in a static export.
- **The panel lists the imports that match several files,** each with its line and the files it matches, and **Ask BMO** beside them.

### 5b: hidden paths dp may read (SEC-02)

- **Built in** (`src/core/dotPaths.ts`): the folder `.github/` at the top of the code folder, and the file names `.gitlab-ci.yml`, `.env.example`, `.env.sample`, `.dockerignore` and `.editorconfig` in any folder.
- **Added per project** (`src/core/dotPathList.ts`, the Roles tab): up to 50 entries, kept in `.dp/dot-paths.json`. They count only on the computer that saved them, for the code folder they were saved for. A list that comes with a cloned or copied folder is ignored, and dp says so.
- **Two lists for two uses.** What a person sees and what BMO reads uses the added entries. What checks the model or writes a file that can be committed (`dp check`, `dp scan`, the import, the coding plan, `dp diff`) uses the built-in list only, so it says the same on every computer.
- **Never readable, whatever the list says:** `.git`, `.dp`, `.env` and its variants (but the two sample names), and names that hold keys, tokens, settings of other programs or typed history.
- **Read only, and always masked.** dp never writes, plans or opens a hidden path. The viewer shows it masked in every version; a file that cannot be masked is refused.
- **Masking knows CI and container files:** `API_KEY=... make`, `--password ...`, `Authorization: Bearer ...`, `curl -u user:...` and `ENV API_KEY ...` are masked; a reference such as `${{ secrets.X }}` stays readable. `className` and `span` no longer count as secret names.
- **`.dp/` is one of the project's own folders,** so no reader of code opens it, also through a link.
- `src/core/acceptedHere.ts` is the "set on this computer" record, shared with the open types of Wave 16b, whose tests pass unchanged.

### 5b: a repository's settings start no program (DRF-05)

A folder that comes as an archive can hold a `.git` whose settings name programs, and git starts them. A plain `git clone` does not bring such settings along.

- **`src/core/gitRun.ts` starts every git command that reads a repository,** with file monitors, hooks, signature checks, downloads and prompts turned off.
- **`git status` and `git diff` are no longer used,** because they run filters and diff programs that no option turns off. dp reads both texts and compares them itself.
- **A repository that takes over 20 seconds** is left alone for 60 seconds, so one request cannot hold the server for the sum of many time limits. What git did not give in time is not called missing: a version is refused with the reason, and the Backtrack window says that some history is missing.
- **Nothing is downloaded:** a version whose files are not in a partial clone is refused with the reason, not shown as an empty model.
- `tests/unit/git-safe.test.ts` opens a repository whose settings name programs that leave a marker file. No dp call starts one.

### 5b: BMO says which file an import means (COD-10)

- **`resolve-imports@1`** (`src/assistant/importChoices.ts`): dp lists the unclear imports of a code diagram with the files each one matches, and BMO chooses one and cites both places.
- **dp checks each row:** both cites hold, the first covers the line of exactly one listed import, and the second is in one of that import's files. The file, the line and the target come from dp's list, never from the answer's text. A row that fails is shown with the reason.
- **It is only shown.** No line is drawn from it and nothing is saved.
- With no unclear import the task is refused. A file that BMO's gate closes is left out and not named.
- Two evaluation cases with five canned answers each (`two-copies`, `left-unknown`).

### Demo

- Tour stops 2 and 8 of `demo/README.md` cover the file toggle and the highlighted files.
- The demo model, its sample code and its history are unchanged: the demo's code diagrams draw exactly the 34 lines they drew before.
- `demo/bmo-eval/` has the two cases of `resolve-imports`. The frozen help text of the evaluation is unchanged, as in every wave since 2b, so it still names this wave's old file.

### Docs

- **Decisions edited:** COD-02 to COD-06, COD-10, COD-15, DRF-05, SEC-02, SEC-04 and SEC-06, each with a row in `docs/decisions-history.md`.
- **Brought in line with the code:** `README.md`, `docs/import-design.md`, `docs/determinism.md`, `docs/planned-change.md`, `docs/planned_features.md`, `docs/product-vision.md`, `docs/architecture.md`, `docs/CONTRIBUTING.md` (the security model, and how to add a language), `tests/README.md` and `.claude/CLAUDE.md`.
- **Manual tests:** `docs/manual-test-plan.md` has the new rows MT-DRAFT-437 to 444.
- **Older mistakes corrected on the way:** the README and two manual tests still said that double-clicking a code file edits it on disk. On the main model it is read only.

### Public surface

5a's changes are in its pull request. 5b makes three changes to `tests/fixtures/surface.json`:

| Change | Why |
| --- | --- |
| `GET /api/code/dot-paths` (permission `open`) | Shows which hidden paths dp reads, those the project adds, and what no list opens |
| `PUT /api/code/dot-paths` (permission `people.manage`) | Saves the added entries on this computer. The same permission as the open types, because both decide what dp may touch |
| `resolve-imports` as a choice of `dp bmo eval --task` | The new task. `dp bmo run` takes it too; the snapshot does not list that command's tasks |

There is no new `dp.*` key, command, flag, exit code or permission. `evidence.json` goes from version 1 to 2, and dp reads both.

## How it was checked

### 5a

Read-only checks by `code-reviewer`, `security-auditor` and `performance-engineer` ran on the finished diff; each finding was fixed in the commit named in the git log.
- **Speed.** The route search of a rare name took about 1,010 ms and a common one about 1,100 ms; they now take about 228 ms and 270 ms (key code of a whole-tree element: about 1,080 ms to about 300 ms). Fixes: `withRealpathMemo`, and `FileListOptions.skip`, so hidden folders are never walked. The scale budgets are 3 times the measure with a floor of 250 ms.
- **An absolute path got around the own-folder rule** in `GET /api/code/file` on main. The route now cleans the path first.
- **Whether a link was closed depended on whether its target existed.** `realFresh` follows a dangling link to where it points, so the decision is the same before and after the file is made; a link to `.git/hooks/x` or outside the code root is refused.
- **A broken `levels.json` closed the gate.** `readIgnore` reads `ignore.json` alone.
- **Import tasks read the intake directly**, so an intake that was there but unreadable gave a prompt with nothing closed. They go through `fileGate` now.
- **BMO marked a qualified name verified when only its last part was checked.** Every part must be a whole name in the lines sent.
- **A hand-edited `dp.code.key` (a name that is not text) crashed readers.** `storedKeyCode` is the one reader.
- **A large search could come back empty instead of partial.** `readGated` gates and reads in rounds.
- **The Key code section refetched `GET /api/code/key` on every model edit.** It fetches when the element's name, code paths or key code, or the model shown, change.
- **Control characters from an answer, the code or the model reached the terminal.** Item 10.
- **Quadratic slash trims** at six sites, then at six more: item 11.
- **The coding plan's progress check read the code without the own-folder rule.** Fixed.
- **Format.** CI's format step failed on `scripts/make-demo.ts`; fixed.
- **Under load,** one local CI run failed two scale budgets (search rare 933 ms against 760, search at a git commit 504 against 270; alone 245 and 85 ms). The Wave 5a scale cases now take the fastest of up to three runs.
- **The final review** (`code-review`, high, on the whole branch), fixed after it:
  - `GET /api/code/key` made the hints on every look, so selecting an element with a large code folder held the server for up to the 2 second budget, and for a Viewer, who never sees them. The hints are now made only with `hints=1`, which the section's **Suggest files** sends.
  - A row dp did not check read "Not checked: Not checked: ...": the section shows the server's words once (`checkLine`).
  - An element with no code paths offered a search that always found nothing: the section says to add code paths, and a scoped search is refused with the reason.
  - `propose-key-code` sent a pinned file that the element's code paths no longer cover (or a folder) first among the excerpts: only files under the code paths go first.
  - "Pin" on a search line with no name to take kept the file with an unseen line: such a line has no Pin of its own (`linePin`).
  - The coding plan showed a key code change as JSON: it uses the words of `dp diff` (`keyCodeListText`).
  - A name of only spaces was refused with an odd message, and a long note could be cut inside a character outside the BMP: a blank name is no name, and the cut keeps whole characters.
- **The final security review** (`security-auditor` on the whole branch: nothing Critical, High or Medium; four Low and seven Info), fixed after it:
  - A link named like an open file once cleaned (`notes.md ` with a space at the end, or `docs\notes.md`) was judged as that file and read as the link, so search and the hints could show masked lines of a file in the model folder or a closed file. `readGated` now reads only a name the gate judged as it is.
  - A hand-edited key code of thousands of entries, each naming something else in one large file, made a check read that file once per entry, holding the server: `storedKeyCode` reads the first 12 and drops a stored name that is not a key code name.
  - Whether a closed code path was there changed what its entries said ("missing or hidden" against the closed reason): the closed test now comes first.
  - A hand-edited code path that is not text made `GET /api/code/key` and a scoped search answer 500: the element summary, those routes and `dp find --code --scope` read code paths through `storedCodePaths`, which keeps only text.
  - A file name with a line break could write lines in the propose-key-code block that read like dp's own: each path and name there is written on one line (`terminalLine`).
  - The import scan walked a link under another name into the model folder: it skips the project's own folders (item 8).
  - The rest are named under Limits: the walk before the clock, no rate limit, the swap check past the memo's cap, `dp diff` and `dp plan` printing model text raw, and a large element's run refused as stale.
- **BMO smoke runs.** Two handoff runs with a fresh agent reading only the prompt: the first refused a row whose quote was a whole declaration line, which led to the task rule that the quote is the name alone; the second gave three verified rows and did not propose the pinned names again. A run with a small local model (Ollama, gemma3:1b) had 0 cited statements, so it proposed no rows and nothing crashed.
- **Accessibility.** Focus moves to a status line after Pin and Remove, names hold the visible text, buttons are off while saving, targets are 24 px. Not checked with a screen reader.

### 5b

**The reader against the old readers and against parsers.** The old readers were run side by side with the new one before they were removed. Their results for the demo and the test strings are kept in `tests/fixtures/code-reader/baseline.json`; `accepted.json` gives the reason of each of the 70 differences (9 reasons). None is a line between two files.

| Code | Import lines: old, lost, added | Definitions |
| --- | --- | --- |
| The demo | 34, 0, 0 | the same but for where a range ends |
| Python's standard library (1,446 files) | 7,093, 0, 26 | ranges: 30,462 of 30,462 as Python's parser says |
| JavaScript and TypeScript packages, and dp's own code | 7,205, 1,194, 2,156 | ranges: 35,095 of 35,098 and 7,442 of 7,443 as a parser says |
| Ruby (no old reader) | | ranges: 15,539 of 15,560 as Ruby's parser says |
| Java (no old reader) | | ranges: 14,296 of 14,297 as a parser says |

Of the 1,194 lost lines, 1,168 are on lines of more than 2,000 characters, nearly all in one generated file, and 26 were in comments. The added ones are mostly `./x.js` leading to `x.ts` and dynamic imports.

**Real projects in the other languages.** One public project each, read only and never run. Twenty random import lines of each were read by hand, and none was wrong.

| Language | To a file | To a folder | Several match | To a library |
| --- | --- | --- | --- | --- |
| Kotlin | 452 | 23 | 402 | 1,292 |
| Scala | 153 | 5 | 170 | 470 |
| C# | 0 | 362 | 0 | 415 |
| PHP | 443 | 0 | 0 | 199 |
| Go | 0 | 245 | 0 | 886 |
| Rust | 619 | 0 | 0 | 486 |
| C++ | 499 | 0 | 0 | 280 |
| Ruby | 1,500 | 0 | 0 | 148 |

Most of Kotlin's "several match" are extension functions and classes that exist once per platform.

**The security audits** (`security-auditor`, twice, read only; nothing Critical or High).

- **The first**, on the hidden paths, git and masking: five Low, all fixed. Values in the commands of CI and container files are masked; a slow repository is paused; `.dp/` is an own folder, also through a link; more names that no list opens; the demo history is never written where a `.git` exists.
- **The second**, on the whole branch: three Medium and five Low. Measured, then fixed:
  - **Medium.** A crafted Ruby or PHP file with thousands of heredoc names on one line made masking quadratic (67 KB took 1.1 s). The step limit now also stops that loop.
  - **Medium.** A list of imports behind a very long name could use up memory. A name past 200 characters is not kept or gone into, and a list stops at 2,000 imports.
  - **Medium.** A secret option behind other text (`MYSQL_ARGS=--password hunter2`) was masked before this wave and not after the first audit's change. It is masked again.
  - **Low.** Backtracking searched a whole file once for each name such as `valid?`: 6.7 s for 20,000 names, now 0.4 s.
  - **Low.** Three patterns of the scan, older than this wave, were quadratic on long lines. They are bounded.
  - **Low.** Card number fields such as `posPan` were not hidden any more, because `span` had been let through. Only `span` and its compounds are.
  - **Low.** File names and text from the code reached the terminal raw in `dp bmo run`'s preview, `dp plan`, `dp import` and `dp scan`. They are cleaned.
  - **Not changed (information):** the scan reads the imports of a file whose name BMO would not open (`credentials.py`), and can name it in `evidence.json`. It stores no value from it, and it did so before.

**The code reviews** (`code-reviewer`, twice, on two halves of the branch), fixed after them:

- **Important.** A file past the 20th of an imported folder counted as "not imported", so the coding plan could call a removed connection done, and `dp diff` could report an import as removed.
- **Important.** The range of a C++ constructor with braces in its initialisers, and of a Kotlin or Scala chain that goes on in the next line, ended before the body.
- **Important.** The coding plan said "not every import could be read" when all the source's files are also the destination's.
- **Important.** An ordinary option definition, `add_argument("--password", "-p")`, was masked as a secret, and an import file that quoted it was refused.
- **Older than this wave:** the coding plan looked at the first 60 files of an element only and did not say so. It looks at 5,000 now and says when there are more. The import check and the import review did the same, and look at 5,000 too.
- **Small ones:** a row of `resolve-imports` could go to the wrong import when the answer cites the files the other way round; the preview did not say which lines of a long file were left out; the second method without a body on one line was missed (Java, C#); C# switch arms were read as methods; a long C macro made a file "cannot tell"; unused results in the manifest readers; two texts in the UI.

**The interface**, against a real server, with screenshots: highlights on main, in a draft, at a git version and on a read-only server; "Used by" in the flow "Make a payment"; the file box; the list of unclear imports, and BMO's answer through a real hand-off; the hidden-path list in a single project and in a hub; a masked file; the scan's new limit and its "scan again" note. Found and fixed: the words about an unpinned function stayed after an undo, and the file box was offered on a diagram with no files.

**Accessibility** (`accessibility-tester`: focus, target size and contrast measured, at 1280, 640 and 400 pixels wide), fixed:

- After Unpin, the focused button could turn into a button for another function. It stays about the same one.
- Focus was lost after Remove and Save in the hidden-path list and after "Show all" on the diagram. It goes to the next control.
- Leaving the hidden-path list with a change lost it silently. It asks first.
- Lines of a highlight told its kind by colour alone. The edge's style tells it too.
- A chip's "changed recently" was only a dot. Its name says so.
- Four targets were smaller than 24 pixels.

Contrast needed no change: 4.71:1 at the lowest, for muted text on a highlight.

**Speed** (`performance-engineer`, against `main` before this part; made-up projects of 5,000 and 20,000 files in Python, TypeScript, Java and Go, so half of them had no import reader before; the fastest of up to five runs, on one machine):

| What | Before: 5,000 / 20,000 files | Now |
| --- | --- | --- |
| Scan (budget 1,600 ms for 5,000 files) | 431 / 1,723 ms | 445 / 1,791 ms |
| Memory of `dp scan` | 120 / 159 MB | 153 / 237 MB |
| Code diagram, files on disk | 23 / 35 ms | 27 / 61 ms |
| Code diagram, a git version, first time | 794 / 962 ms | 324 / 404 ms |
| Code diagram, a draft compared with its base | 1.0 / 1.8 s | 1.5 / 2.6 s |
| Search for a rare name | 227 / 663 ms | 241 / 707 ms |
| Backtracking over 10 steps, on disk | 5.7 / 7.1 s | 3.1 / 3.5 s |
| Backtracking over 10 steps, a git version | 8.2 / 9.9 s | 2.7 / 3.2 s |
| Coding plan with 20 connections | 104 / 238 ms | 113 / 406 ms |
| Check of an import file with 100 relationships | 113 / 165 ms | 273 / 1,024 ms |
| `dp diff --base main` | 26.7 s / not measured | 1.3 s / not measured |
| The built UI, `app.js` | 1,250,806 bytes | 1,268,253 bytes |

- **Slower and accepted:** the import check and the comparison of a draft read more, because Java and Go imports are now read and every file of a component is looked at. Both start when a person asks for them.
- **Fixed on the way:** a listing asked the disk for the real path of every file, which made the code diagram 4 to 7 times slower (388 ms for 20,000 files). It asks for links only now, because the walk knows where everything else is. Backtracking and `dp diff` started one git process for each file of a git version; they start one for all.
- The scrolling of a 5,000-line file in the Backtrack window stays smooth (34 ms at most for a step).

**The final code review** (`/code-review`, high, on the whole branch): three findings, all Important, all fixed, each with a test that fails on the code before.

- A comparison of two versions left out an import that came or went when a limit had left *other* imports of the file open, for example in a repository with more than 200 .NET project files.
- When git took too long, a version's code was shown as missing, and its files as added or changed. The request now gives the reason.
- Backtracking marked every line of a file as changed when git became slow part way through. It marks none and says that some history is missing.

**The final security review** (`/security-review`, by `security-auditor` reading the whole branch): nothing High or Medium. It names again that `dp diff` prints model text to a terminal without cleaning it, which is older than this wave and listed under Limits. It did not read the pattern files line by line; the tests for hostile text cover those.

**The whole suite:** `npm run ci` passed in 309 seconds on the finished code: types, lint, format, 202 unit files with 4,264 tests, the test list, the built UI unchanged by a build, 590 browser tests (none skipped), the demo unchanged by `make-demo`, the package contents, and an install of the package that starts. `npm run surface:check` agrees with the snapshot.

**BMO runs.** `resolve-imports` on a scratch copy of the demo with one unclear import:

- Hand-off, answered by a fresh agent that saw only the prompt (2,568 tokens): 2 of 2 statements cited, one row checked and right, two honest open questions.
- A local model with 1 billion parameters: 19 statements, none cited, so all were held back and no row was shown. 11 seconds.
- `dp bmo eval --canned`: 152 answers over 27 cases, each scored as its kind says.

## Differences from the wave file

### 5a

- **No lock and no 409.** One process runs one search at a time, because a search is synchronous, so the planned "a second search gets 409" has nothing to guard. The cost: one search can hold the whole process, every project of a hub included, for up to its 2 second budget.
- **No search box.** Search is in the Key code section, in the BMO chat as `/where` and on the command line. The plan's step 4 listed a search box.
- **A third rule ID.** `key-code/outside-paths` joins the two Wave 6 asked for.
- **The `longest` hint** is the longest file no earlier signal named, because a literal "the one longest file" would often name nothing.
- **Two things changed past the plan** (they are in the decisions): the own-folder rule was extended to every reader of code, BMO's gate included (a doc picked by path or a link could send a hand-off prompt otherwise), and BMO's gate refuses every file when the intake or ignore file cannot be read.
- **Beyond the plan, fixes found on the way:**
  - A code path `.` covered nothing in `codePathCovered`, so mapping a file to an element whose code path is `.` was refused in a draft. `pathsCover` fixes it.
  - A git version of a code root in a repository subfolder listed and read nothing, because `ls-tree` ran without `--full-tree`.
  - `SKIP_DIRS` moved to `codeFiles.ts` (`codeMap.ts` re-exports it).
  - `POST /api/code/open-local` refuses the project's own folders.
  - `tests/unit/credential-backup.test.ts` failed about once in a hundred runs, when a short word turned up in random base64; it now looks for short words outside the sealed fields.
  - `tests/browser/line-editing.spec.ts` failed about once in ten runs under load, on `main` too (3 of 30 runs with 10 workers): after a save the line is drawn again, and its clicks aimed at the middle of the line's box, which a line with corners need not cross. They now aim at a point of the drawn line once it has stopped changing (0 of 30 after the fix).
  - `propose-key-code` is refused with 422 when the intake or the ignore list cannot be read, before a prompt is built.
- **`where` runs only with one name-like word** after it (`nameToken`); `where parse order` is free text and runs as find.
- **Not built from the plan's list, for later:** BMO's component-to-file link proposals (Wave 15), `GET /api/code/search` hiding a file by a role's rule (Wave 19), and everything of 5b.

### 5b

- **The old readers are gone,** not kept beside the new one. The wave file allowed the removal once the table matched them on fixtures; it was measured on far more code than that (above).
- **Call imports count anywhere in a line** (`require("x")`, `import("x")`). The wave file anchored every pattern at the start of a statement, which would have missed nearly all of them in real code.
- **A path end counts only with two or more parts** (one is enough for a quoted C include). One-word imports such as `import sys` would otherwise draw false lines.
- **The project files that say how a project's own imports start** are read, and a pack may name usual source folders. Without them Go's `import "log"` led to any folder with that name.
- **Brackets are jumped,** instead of joining the lines inside them, which hid functions inside a callback.
- **The toggle follows COD-05:** files on a relationship line. The wave file said "import line to another element", and no diagram draws those.
- **Changed lines are worked out against the text shown.** Before, they came from the working tree, also when a draft or a git version was open.
- **An unclear import counts against nothing.** The wave file did not say so; without it the import review would have marked true relationships as contradicted.
- **Beyond the plan:**
  - the safe way to start git (DRF-05), after the plan's security review found that a hostile `.git` folder could start programs;
  - masking of secrets in the commands of CI and container files, which hidden paths made visible;
  - each Maven or Gradle module is found by its own build file, so the lists of modules in `pom.xml` and `settings.gradle` are not read;
  - the scan's `component-depth` limit, found on real Java, Kotlin, Scala and C# projects.

## Limits and not verified

### 5a

- Search is synchronous: one search, or one press of **Suggest files** (`GET /api/code/key` with `hints=1`), can hold the process (every project of a hub) for up to its 2 second budget, and nothing stops repeat calls. The listing runs before the first look at the clock: on disk it reads every folder until it has 50,000 files, so a tree of very many folders and few files is walked whole, and a git version lists its whole tree with one `ls-tree` (up to 128 MB and 20 seconds) and reads with one `cat-file` batch of up to 64 MB. None of that is bounded by the 2 seconds. There is no rate limit either: a signed-in Viewer can keep the server busy with these GETs, and so can a page on another site in a browser that sends no `Sec-Fetch-Site` (Safari before 16.4), though it cannot read the answers.
- When a listing hits its 50,000 cap, the code folder keeps the first files in walk order and a git version the first in sorted order (each stable).
- A path inside a skipped folder (`node_modules`, `dist`, ...) is left out of listings, but the gate has no rule against it (as for BMO).
- Moved and ok are by token occurrence only: a call to the name on the pinned line reads ok. The definition cue (5b) improves it.
- The home page card's counts leave key code out: `checkProject` is called there without a gate, and the card is cached by model version.
- The hints read every file of the element's code paths, up to the caps, to count which file names others mention. The 10,000-file and 64 MB caps of the hints are not tested (no cheap fixture); the time cut is. On a slow disk the hints, so the prompt, can differ between the preview and the run; the hash check then refuses the run as stale, which is safe.
- Planned code edits in a draft and changes on disk do not refresh the Key code section's checks while the element stays selected: the model version does not change with them.
- `dp diff`, `dp roles list`, `dp users list` and `dp history` print model text without `terminalSafe` (key code included in `dp diff`). `dp plan` did so too until 5b.
- The check that a file was not swapped for a link during one search uses the real paths that call keeps. Once it keeps 100,000 answers (a few for each file, so only in a very large tree), a later file is read without that check. A swap needs write access to the code folder and timing inside one search, and gains no more than the masked lines of the link's target.
- `dp find` ends with `process.exit` in its model search, which can cut a long piped output (`dp find --code` sets `exitCode` and lets the output drain).
- A trailing-slash pattern stays at `hosts.ts`, `connectionTest.ts` (URLs from the person's own settings), `demoSystem.ts` and `git.ts` (a fixed folder name): none takes text from a repository.
- `dp check`'s code-path warnings (and the challenge lines sent to an LLM) say whether a closed code-path folder exists ("points to X, which does not exist"). That is older than 5a; the key code lines never do.
- Pins are checked by name, not by what the name defines; `challengeLints` carries key-code lines on main only.
- A pinned path that is now a link to a file outside the code folder, or to a hidden file, reads file-missing, as the tree, the viewer and search treat it (they show it nowhere); it is not told apart from a file that is gone.
- The coding plan's details show a changed condition, data access or attachments as JSON (older than 5a); key code is in words.

### 5b

**How far the reader was checked**

- Python, JavaScript, TypeScript and Ruby were compared with an old reader or the language's own parser on large code. Java's definitions were compared with a parser. The imports of Kotlin, Scala, C#, Go, Rust, C++, Ruby and PHP were checked on one public project each, 20 random lines per project read by hand. Swift was checked on fixtures and one project.
- It is approximate and says so. It sees what a line of text shows, not what a compiler knows.

**What it does not find, by language**

- **Every language:** imports built at run time, injected dependencies, generated code, and lines over 2,000 characters.
- **Java, C#, Kotlin, Scala and PHP:** classes of one package or namespace use each other without an import, so there is no line between them.
- **Kotlin and Scala:** an import of a function or value at the top of a file does not lead to its file. A function name that several files define is unclear. A project that leaves the first folders of its package out of its folders gets no lines from those imports.
- **C#:** a namespace that does not follow the folders leads nowhere. A `using` gives a line to every file of the folder (at most 20).
- **Go:** `replace` directives and build tags are not read.
- **Rust:** `use name::X` without `crate::` or `self::`, `#[path]`, `include!`, a renamed dependency, and `mod b;` inside an inline module.
- **C and C++:** include folders set only in build files (other than `include` and `src`), and includes through a macro. `<sys/types.h>` can lead to a project's own copy when exactly one exists.
- **Ruby:** constants used without a `require`, and paths built with `File.join` or `expand_path`.
- **PHP:** an indented `use` in a namespace with braces, and `require $path`.
- **Ranges can be too short** for a TypeScript return type written over several lines, a ternary over several lines, an arrow body behind a comment, and an unindented Ruby class body. C++ `struct A<K, C>::Node {` and a JavaScript method named `with` are misread.

**Unclear imports and limits**

- The code diagram, `dp diff` and backtracking show the first 60 files of an element, as before.
- In a repository with more than 200 project files of one kind, or 50,000 code files, an import that matches nothing could lead to a place dp did not look at. dp then says that it cannot tell, also about a library.
- At most 20 are listed for a diagram, each with at most 20 files. `resolve-imports` cannot verify a file beyond those 20.
- A class that exists once per platform or library version stays unclear.

**The scan**

- Components are looked for two folders deep from the container's folder. Java, Kotlin, Scala and C# projects with long package paths therefore give no component until `componentDepth` is raised (at most 10). The scan says so. See Questions.
- Gradle files are code: only the common forms are read.

**Backtracking**

- The Backtrack window does not take the focus when it opens, keep it inside, or give it back when it closes, although it says it is a dialog. This is older than 5b.
- A class that another step uses is marked on its first line only. A name imported under another name, or passed on by a file in between, is not marked. A function can be marked when its name stands in the importing file for something else.
- Without git, or in a repository that is too slow, nothing is marked as changed. For a slow one the window says so.

**Hidden paths**

- A file at a hidden path is never marked as used by another step, and its imports are not read.
- Masking knows common forms of a secret. A value in a form it does not know is shown to a person who may read the code, and could be sent to BMO after the preview showed it.
- When more than one person shares a computer account, the added entries count for all of them.
- A shell array with one item per line, and a value without quotes in one, are not masked.
- A file in an added folder can be searched, opened and cited, but not mapped to an element: a code path is part of the model, and the model's rules use the built-in list only, so that `dp check` says the same on every computer.

**Not checked:** a real screen reader, a browser's own zoom, and Safari and Firefox for focus and layout.

## Notes for the release entry

### 5a

- **Added.** Code search (`dp find <name> --code`, `where <name>` in BMO, `GET /api/code/search`); key code on an element (Key code section, checks in `dp check`, dp's suggestions on request, `GET /api/code/key`, `dp.code.key`); BMO's `propose-key-code` with every row checked by dp; `--without keycode` in the export; the demo's key code and tour stops.
- **Changed.** A `GET` or `HEAD` to `/api/*` whose `Sec-Fetch-Site` is `cross-site` or `same-site` is refused (403 "Cross-site requests are not allowed."). The app, the CLI, scripts and typed addresses are unaffected; a page on another origin, another localhost port included, can no longer load dp's API answers. Text printed by `dp bmo run`, `dp find`, `dp help`, `dp context` and `dp check` shows control and direction characters as spaces.
- **Fixed.** The code viewer, the tree, the files route and the code diagram no longer show the project's `architecture/` folder or BMO's hand-off folder when the code folder holds them. The import scan no longer walks a link into the project's `architecture/` folder. A git version of a code folder in a repository subfolder listed nothing. Mapping a file to an element whose code path is `.` was refused in a draft. BMO refuses every file, and a prompt is not built, when the import intake or the ignore list is there but cannot be read.

### 5b

- **Added.** Import lines, function lists and import checks for Java, Kotlin, Scala, C#, Go, Rust, C, C++, Ruby and PHP, and function lists for Swift. Whole code files with highlights in backtracking (pinned, changed, used by another step), with pin and unpin there. "Only files on a line to another element" on the code diagram, and the list of imports that match several files. BMO's `resolve-imports`, checked by dp and only shown. Reading of `.github/`, `.gitlab-ci.yml`, `.env.example` and a few more hidden paths, masked and never written, with up to 50 more per project on the Roles tab. Files per language on a component. The scan reads Maven, Gradle, Cargo, Bundler, Composer and .NET project files.
- **Fixed.** JavaScript and TypeScript imports in comments no longer draw lines, `import("x")` does, and `./x.js` finds `x.ts`. Changed lines in backtracking are those of the version shown. A repository's own git settings can no longer start a program when dp reads it. A relationship is no longer marked as contradicted when dp could not read the imports. A field named `className` or `span` is no longer masked as a secret.
- **Changed.** Search and the key code check put definitions first. The scan's evidence file is version 2, so an older one says to scan again. A code file at a hidden path is shown masked in every version. The project's `.dp/` folder is never shown as code.

## Questions

- **OQ-COD-3:** should a folder that holds only one other folder count toward the scan's depth limit? Recommended: no, so that projects with long package paths (Java, Kotlin, Scala, C#) give components without raising a setting. Answered by the owner after the merge (2026-12-22): as recommended. Recorded in COD-02 and built in a change of its own, together with OQ-COD-2 (PR #63).
  - For the release notes, **Changed:** the scan finds components in projects with long package paths without a setting. **Fixed:** a table or topic named like a secret (`credentials`) no longer stops the static export or garbles what BMO is sent, and the value of a JSON object that names a secret is masked wherever it stands in the object. An entry in a project's "not a secret" list for such a name now also lets the value beside it through: look at the list once.

## Feedback

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file. The questions were asked about code facts, before the owner chose search and one pattern-table reader; the "Applied" lines say what changed._

### ★Q5.1 How should dp read code?

**Analysis** [Fact]

- dp reads code with small hand-written tokenizers and regular expressions, and has no parser dependency (`src/core/codeMap.ts:98-232`, `package.json:39-43`).
- JS and TS imports come from one regular expression over the raw text (`codeMap.ts:36`, `:245`). So commented-out imports count, and dynamic imports are missed.

**Options**

1. **A tokenizer per language.** No dependency and the same result every time, but unusual syntax is missed.
2. **tree-sitter grammars compiled to WebAssembly.** Real syntax trees for many languages, called from TypeScript. It adds a dependency and a few MB to the package [Training].
3. **Reports from each language's own tools.**

**Recommended.** Option 1, including a JS/TS tokenizer that drops comments and strings, as the Python one does. Every approximate result is labelled. Revisit option 2 if Wave 7's complexity and LCOM numbers need it.

**Owner's thinking:** Remove non-LLM reading of code. It can search and show you specific searches like if I search the name of a function in BMO offline (no-LLM) it'll show me the file for it. Much more simple for no-LLM code reading

**Applied.** **Revised (see Q5.8).** The first reading was 'dp reads no language at all'; the follow-up says regexes for the major languages are wanted. Final: **one regex reader**, a table of patterns for the major languages run the same way on every code file, with every result labelled approximate; the exact readers stay until the table matches them. Plain-text search comes first (offline BMO `where <name>`, `dp find <name> --code`), shows files and lines, and marks hits that look like a definition. Recorded as COD-06.

### ★Q5.2 Which languages after Java?

**Recommended**

- Java now, with Kotlin imports in the same pass; they use the same syntax.
- Go next: `go.mod` is already read (`src/import/scan.ts:431-452`).
- C# later.

This depends on who dp is for (★A1).

**Owner's thinking:** The above should be applicable to any programming language, nothing should be programming language specific.

**Applied.** 'Any programming language' is met by one pattern table for the major languages (Python, JavaScript and TypeScript, Java, Kotlin, Scala, C#, Go, Rust, C and C++, Ruby, PHP, Swift) and no code per language. Data-only packs for Python, JS/TS and Java add manifest names, hints and test folders. A language that is not in the table still gets search. Adding a language means adding patterns and a test string.

### Q5.3 Java builds

**Proposed**

- **Maven:** `pom.xml` modules, packaging and dependencies.
- **Gradle:** `settings.gradle` includes, and dependencies in their common forms. Gradle files are code, so only the common forms can be read.
- **Container candidates:** a module with an entry point (a `main` method or a Spring Boot application class), or one packaged as a war.
- **Two approximations, labelled:**
  - classes in the same package need no import, so those lines come from same-package names;
  - a wildcard import gives a line to the whole package.

**Recommended.** Yes.

**Owner's thinking:** Do we still need Java builds/sample code with the above in mind? (asked once for Q5.3 and Q5.4)

**Applied.** A small `pom.xml` and Gradle reader is built, like the one for `package.json` (modules, packaging, dependencies in common forms, container candidates). Java source is read by the table reader.

### ★Q5.4 Java sample code

**Analysis** [Fact]

- CLAUDE.md says: "Everything is TypeScript. Do not add Python or other-language code."
- The demo already has Python sample code (`demo/sample_code/api`, `pipeline`). It is data that gets scanned, not dp code.
- CI has no Java runtime, and the demo system's services are TypeScript (the demo system, `src/demo/demoSystem.ts`).

**Options**

1. Java only as test fixtures.
2. Also a small Java service in `demo/sample_code`, scanned but never run.

**Recommended.** Option 1. Choose option 2 if you want the demo to show Java.

**Owner's thinking:** (Answered with Q5.3: do we still need Java sample code?)

**Applied.** No Java sample code and no Java fixtures, and CLAUDE.md's 'everything is TypeScript' needs no exception. Tests write small plain-text fixtures from strings into a temporary folder, in no particular language.

### ★Q5.5 How `tools.py` and other shared helpers are treated

**Proposed** (see 0.2)

- **When a file is a shared helper:** its folder has a known name (util, utils, common, shared, helpers, tools, lib), or at least N components import it.
- **How shared helpers show:**
  - with a badge;
  - left out of the lines between components by default; a toggle shows them;
  - no longer "unmapped" once they have the role.
- **When shared code becomes a box:**
  - a "shared" component is proposed only above the threshold;
  - code shared by several containers is proposed as its own container (MOD-02).
- **Your overrides** go in the intake, for example `"roles": {"src/tools.py": "shared"}`.

**Recommended.** Yes. Your thinking could set N (we suggest 3) and the folder names.

**Owner's thinking:** Since I no longer care about how the code specific things work, i dont think we should be mapping tools.py and such. I only want to see the main files and functions related to a C3 object with that in mind (asked once for Q5.5, Q5.6 and Q5.7)

**Applied.** The shared-helper rule (folder names, N = 3, intake overrides), the file roles and the badges are dropped. A component instead shows **key code**: its main files and functions, stored as `dp.code.key`. A person pins them (from a search result or the file picker); dp checks each file still exists and holds the name; dp offers hints without an LLM (a file named like the component, mentioned by several of its files, the longest); BMO can propose entries, and dp verifies the path and the name before they can be pinned. `tools.py` is a code file like any other: no box, no role, and no special line. If it matters to a component, someone pins it.

### Q5.6 Config files as evidence

**Recommended**

- Keep names and hosts only, passed through the same redaction as BMO (`src/assistant/redact.ts`). Never keep values.
- `.env` and `.github/` stay closed (SEC-02).
- This covers Java's `application.yml` and `.properties` files, and Python settings modules.

**Owner's thinking:** (Answered with Q5.5.)

**Applied.** Config facts are dropped with the language readers. The scan's existing reading of env samples and compose stays as it is. `.env` is never read; the dot-path read allow-list (SEC-02, above) decides what else is read.

### Q5.7 Content hashes

**Analysis** [Fact]

- `evidence.json` stores file sizes, not hashes (`scan.ts:932`). An edit that keeps a file's size is invisible.
- `evidence.json` is committed.

**Options**

1. Hashes in `evidence.json`. Every edit changes it, which makes noisy diffs.
2. Hashes in a git-ignored `.dp/cache/`. Fine on one machine, but CI can't say what changed since a given point.

**Recommended.** Option 2. Wave 13 stores the contract fingerprints it needs in the model instead.

**Owner's thinking:** (Answered with Q5.5.)

**Applied.** No content-hash cache in Wave 5: search needs none. Wave 14 hashes what it indexes, and Wave 13 computes a fingerprint from a small JSON file when asked.

### ★Q5.8 What happens to the code reading that is already built?

_It comes from "remove non-LLM reading of code" (Q5.1)._

**Analysis** [Fact]

- Built today and language-specific: Python and JS/TS imports and function lookup (`src/core/codeMap.ts`), the component-to-component import lines in the scan, the code level diagram, the unmapped-code warning, and the import check in the coding plan.
- Not language-specific and not affected: code paths on elements (`dp.code.paths`), the file viewer, the scan of manifests, compose and Dockerfiles.
- We read Q5.1 as "do not build more of this, and do not rely on it". It could also be read as "take it out".

**Options**

1. **Freeze.** Keep what exists, label it "Python and JS/TS only" in the UI and docs, add nothing, fix bugs only. New work (search, key code, model metrics, the interview) does not depend on it; the interview uses the import lines where they exist.
2. **Remove the import reading and function lookup.** Keep code paths, the viewer and search. The code diagram would show files without import lines; the scan's component lines and the coding plan's import check go.
3. **Remove all of it,** including the code level diagram.

**Recommended.** Option 1 now, and look again before 1.0.0. Removing built features is a bigger step than not building more (the scope review makes the same point), and the import lines are the only evidence dp has for lines between components. **Trade-off:** two ways of reading code live side by side, one of them language-specific, and the docs must say so.

**Owner's thinking:** Remove the non-LLM reading of code, just do the regex expressions and things can be generalized to all types of major coding languages

**Applied.** Option 2 in spirit, with a replacement and a safety rule. **One regex reader** (a pattern table plus one engine, line-start anchoring, one masking pass, data-only language packs) takes over `scanImports` and `findFunctions`, so the code diagram, the scan's component lines, the unmapped-code warning and the coding plan's import check keep working and cover the major languages, not only Python and JS/TS. The exact Python tokenizer and the JS/TS reader stay until the table matches them on the demo and the fixtures. BMO is offered only for unresolved cases and each answer is verified against the file. Everything the table returns is approximate and says so. Step 1 records the old results as a baseline, step 6 lists every difference. **Trade-off:** regexes without a tokenizer can read a commented-out or string-embedded import as real (a generic comment cut helps but is not exact), and the resolver matches a specifier to files by path, so two files with the same path tail are ambiguous (dp draws no line then, and says so). The old Python tokenizer is exact for Python; it goes only when the table matches it. Part C.

### Owner answers (the wave file's section of that name, as written)

- **Q5.1, Q5.2:** search instead of reading; nothing language-specific in code. **Revised by Q5.8:** regex patterns for the major languages are wanted for reading code, so reading becomes one engine and table (part C), with data-only language packs for Python, JS/TS and Java.
- **Q5.3, Q5.4:** a small `pom.xml` and Gradle reader is built (part C). No Java sample code and no Java fixtures. Tests write small plain-text fixtures from strings into a temporary folder, one string per language, and check in no sample source files.
- **Q5.5, Q5.6, Q5.7:** no mapping of `tools.py` and similar; main files and functions of a C3 object only; no config facts; no hash cache.
- **Q5.8:** replace the existing per-language reading with regexes for the major languages. Applied as part C: line-start anchoring and one masking pass, BMO only for unresolved cases and verified, the exact Python and JS/TS readers kept until the table matches them on fixtures.
- **Highlights and backtracking:** highlights are pins, changed lines and imported functions, edited by pinning. The code-diagram toggle is built (item 10).
- **Search and definitions:** "What can we do about this?" Applied as the definition cue in item 1.
- **Vision:** feature H (codebase importing) and feature L (BMO finds and explains code).

