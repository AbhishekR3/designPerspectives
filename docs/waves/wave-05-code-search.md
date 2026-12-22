# Wave 05: Code search, key code and one pattern-table code reader

|                 |                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | dp searches code as plain text, a component's main files and functions are pinned, and one **regex reader** (a table of patterns plus language packs that are data only) takes over reading code, kept beside the exact readers until it matches them on fixtures. In two parts: **5a built** and merged (PR #59, merge commit `f861186`, December 21, 2026; see "Part 5a as built" below); 5b planned. Ready to run after Waves 1 and 2 (2b) |
| **Branch**      | Two branches, each from `main`: `feat/w05a-code-search-key-code` (5a, built), then `feat/w05b-pattern-reader` (5b)                                                                                                                                                                                                                                                                                  |
| **Size**        | L, in two parts, each its own branch and pull request: 5a is search and key code (steps 2 to 5; built); 5b is the reader and language packs (step 6)                                                                                                                                                                                                                   |
| **Release**     | 0.10.0 (with Waves 14a, 33, 15)                                                                                                                                                                                                                                                                                                                     |
| **Depends on**  | Wave 1 (context packs, citations) and Wave 2b (the list of fixed BMO commands and `dp find`). The backtracking numbers (3 commits per code file, windows of 7, 14, 30 or n days with 7 as the default) are already in place from the pre-wave batch                                                                                                 |
| **Owner items** | 14 (more languages) and 8 (config files, `tools.py`) ([README.md](README.md#where-each-item-went))                                                                                                                                                                                                                                                  |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave. Also read [../import-design.md](../import-design.md) (what the import is for and what matters to C4 at each level).

## Goal

Three things, with no code written per language:

1. **Find code by name, with no LLM.** Type a function, class or file name, offline in BMO or on the command line, and dp shows the files and lines where it appears. Hits that look like a definition are marked and listed first.
2. **Key code.** A C3 component (or any element with code) shows its **main files and functions**, a short list a person pins. dp checks each entry against the code. With an LLM on, BMO can propose entries; dp verifies them first.
3. **One pattern-table reader** for imports and definitions, with data-only language packs (Python, JavaScript/TypeScript, Java) and a small Maven/Gradle reader. It takes over from the separate Python and JS/TS readers once it matches them on fixtures, so the code diagram, the component lines in the scan and the coding plan's import check work for more languages. Its results are labelled approximate.
4. **A whole file with highlights** when backtracking from a step: the file is shown in full, and the main code (pins, recently changed lines, functions other steps import) is highlighted.

dp has no module, tokenizer or branch for any single language in the reader. A language is covered by data (patterns and a pack), and a language with no pack still gets search.

## Owner requests covered

> - Add more languages to be supported such as Java
> - How does config files/common functions such as tools.py show up in this?

The owner's answers ([the questions section below](#questions-options-and-answers), Q5.1 to Q5.8):

- "Remove non-LLM reading of code. It can search and show you specific searches like if I search the name of a function in BMO offline (no-LLM) it'll show me the file for it."
- "The above should be applicable to any programming language, nothing should be programming language specific."
- "I don't think we should be mapping tools.py and such. I only want to see the main files and functions related to a C3 object."
- Later, on what to do with the readers already built (Q5.8): "Remove the non-LLM reading of code, just do the regex expressions and things can be generalized to all types of major coding languages."
- On search not telling a definition from a call: "What can we do about this?" Answer: the definition patterns of the table.

## What exists today [Fact; anchors from the earlier survey, the re-anchor step confirms them]

**Code access**

- `src/core/codeFiles.ts` reads code from the code root on disk, a draft's planned code edits, or a git commit. Paths are confined to the code root and symlinks are resolved.
- Dot paths: dp never writes under a dot folder. Reads of dot paths come only from an allow-list: by default `.github/`, `.gitlab-ci.yml`, `.env.example`, `.env.sample`, `.dockerignore` and `.editorconfig`, plus entries a person with `people.manage` adds per project (SEC-02). All read text is still masked. `.env` is never read, and its values never become dp credentials. The allow-list is built in this wave. The intake can close more (`mustNotOpen`, `scope.include`, `scope.exclude`, `src/import/intake.ts`), and COD-03 says who may loosen it.
- Code files: 1 MB is the size limit for reads and writes. A larger file gets a message naming the size and saying "edit it outside dp" (built in [Wave 27](wave-27-review.md); a read-only head-and-tail view comes later).
- `redactText` (`src/assistant/redact.ts`) masks secret-looking values.
- The code viewer is `FilePanel` in `ui/src/panels/MultiSelectAndFilePanels.tsx`. The file pickers are in `ui/src/panels/CodePickers.tsx`.

**Readers that the table takes over from (after fixtures match)**

- `src/core/codeMap.ts`: `SOURCE_EXT` and `JS_IMPORT` (`:33`, `:36`, one regex over raw text), the Python tokenizer `pythonStatements` (`:98-148`) and `pyModules` (`:153-192`), the resolvers `resolvePy` (`:194-220`) and `resolveJs` (`:222-232`), `scanImports` (`:235-249`, only `.py`, `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`), `findFunctions` (`:484-523`, JS/TS and Python regexes), `expandPaths` (60 files per object, `:35`, `:92`).
- `src/import/scan.ts` counts source files by extension (`LANG_BY_EXT`, `:67-103`, `CODE_LANGS`, `ANALYSABLE`, `:104-106`) and builds the folder graph from the imports (`:966-975`).
- Users of these: the code level diagram, the scan's component-to-component lines, `unmappedCode.ts`, the coding plan's check (`src/core/codingPlan.ts:229-234`), the import review (`src/import/review.ts:162-163`).

**Things this wave does not change**

- Manifest, compose, Kubernetes, Dockerfile and env-sample reading in `scan.ts`: these are files about the system, not source code.
- An element's code paths, `dp.code.paths` (`src/core/modelEdits.ts:69`).

**BMO**

- Excerpts for a prompt are ranked by fixed rules (`src/assistant/codeExcerpts.ts:272-345`).
- Wave 2 adds `src/assistant/commands.ts`, the fixed commands BMO answers with the LLM off (COD-10), and `dp find`.

## Design

### A. Find code by name

1. **`src/core/codeSearch.ts`** (new).
   - **Input:** a name, an optional scope (a set of code paths, for example one component's), and a limit.
   - **Match:** the name as a whole token (letters, digits, `_`, `$`). Then, labelled, the same words in another style (`parseOrder`, `parse_order`, `ParseOrder`, `parse-order`). Then, labelled, the name as part of a longer token.
   - **Looks like a definition** (the answer to "search can't tell a definition from a call"). A hit line that matches one of the definition patterns of item 9 for that name is marked "looks like a definition" and sorted first. This is a heuristic, shown as one, and a file in a language the patterns do not cover simply has no marks.
   - **Result:** grouped by file: path, hit count and up to three lines (line number and the line, cut to 200 characters). Order: definition hits, then name in the path, then whole-token before partial, then more hits, then shorter path, then path order. Same input, same output.
   - **What it reads:** the same gate as the code viewer: code root, draft or git commit; the hidden-path rule, the intake's closed paths, skip folders. A file over 1 MB, or with a NUL byte in its first 8 KB, is skipped. If a limit cuts the search, the result says "searched N of M files".
   - **Lines are masked** by `redactText`, as the viewer masks them [the re-anchor step checks].
2. **Where it appears**
   - BMO with the LLM off (COD-10): a fixed command `where <name>`. Free text keeps running as `find`. Results are file chips that open the viewer at the line.
   - `dp find <name> --code` (Wave 2's `dp find` gains the flag).
   - `GET /api/code/search?q=&scope=`, with the code viewer's permission (`open`).
   - A search box in the Key code section (item 4); each result has a **Pin** button.
3. **No index.** Search reads files when asked. Wave 14's word index is for choosing BMO's context.

### B. Key code on a component

4. **`dp.code.key`** on an element: `[{path, name?, line?, note?}]`, at most 12 entries.
   - An entry without `name` is a **main file**. With `name` it is a **main function (or class, or anything named)** in that file; `line` is where it was when pinned.
   - `modelEdits.ts` cleans it (`cleanKeyCode`): a safe relative path, no hidden path, capped text, no duplicates. If the element has code paths, the file must lie inside one of them. Existence is a check, not a save error, because code changes under the model.
   - It is a `dp.*` property: drafts, undo, `dp diff` and merge handle it.
5. **Checks dp makes itself** (computed; `dp check` warnings, and Findings once Wave 6 is in): the file is gone; the name is not in the file any more. A moved line is information: "moved to line N".
6. **The panel.** A "Key code" section on the element panel: chips that open the viewer at the line, "Add" by searching a name (then Pin) or by picking a file, and each entry's check result. A function entry also shows "looks like a definition" when the pattern table finds one.
7. **Hints without an LLM** (heuristic, never saved without a click). For a component with code paths, up to 5 files, each with the signal that put it there: its name without the extension equals the component's name or its folder's; its name appears in at least 3 other files of the component (or the generic reader shows at least 3 of them importing it); it is the longest file.
8. **BMO proposals (LLM on).** A task `propose-key-code`, scope an element (or a container's components, one run each).
   - The pack is Wave 1's: model text for the scope, excerpts through the file gate, the manifest.
   - The answer is a list of `{path, name?, line?, why, cite}`.
   - **Checks:** Wave 1's verifier checks the cite. dp also checks that the path passes the gate and that `name` occurs in that file near `line`. A failure shows as "could not be verified" and cannot be pinned.
   - Rows are accepted one by one into `dp.code.key` (a person with `edit` on main, or with `draft.edit` into a draft), labelled "proposed by BMO" until then (A6).

### C. One pattern-table reader (step 6)

9. **`src/core/codeReader.ts`** (new) is one engine over one pattern table; there is no function, file or branch per language in it.
   - **The pattern table** (`src/core/codePatterns.ts`) is data: a list of `{id, kind: import | definition, regex, capture}`. Patterns are **anchored to the start of a line** (after indent and modifiers), so an import-looking word in the middle of a line or a string is not read. It covers the major languages: Python, JavaScript and TypeScript, Java, Kotlin, Scala, C#, Go, Rust, C and C++, Ruby, PHP and Swift. A file counts as code by the extension list that `scan.ts` already holds, which is the only extension table.
   - **One generic masking pass** removes comments and strings before the patterns run. Its only per-language data is the comment marks and quote marks. (`#include`, `#import` and `#define` lines are not comments.)
   - **Language packs** are data files, not code: one each for Python, JavaScript/TypeScript and Java. A pack holds extensions, comment and quote marks, import and definition patterns, manifest names, entry-point and framework hints (always marked as hints, never facts) and test folder names. Adding a language is adding a pack and a test string.
   - **Files per language** for each component are counted from the packs' extensions and shown beside the component (with the Wave 15 interview and the scan).
   - **Maven and Gradle.** A small reader for `pom.xml` and Gradle files (like the `package.json` reader): modules, packaging and dependencies in their common forms, and Java container candidates (a module with a `main` method or a Spring Boot application class, or one packaged as a war). Gradle files are code, so only the common forms are read. Labelled approximate.
   - **Import patterns** (examples): `import x from 'y'`, `require('y')`, `import('y')`, `from y import z`, `import y`, `import a.b.C;`, `import "pkg"` (including a grouped block), `using A.B;`, `use a::b;`, `#include "x.h"`, `require 'x'`, `import Foundation`. The capture is the specifier.
   - **Definition patterns** (examples): `def name`, `function name`, `name = (...) =>`, `func name`, `fn name`, `fun name`, `class|interface|struct|enum|trait|object|record|type name`, and a method-looking line (modifiers, a type, `name(`).
   - **Resolving an import to a file** is generic. A relative specifier is resolved against the importing file's folder, trying any extension and `index.*` or `__init__.*`. A dotted, `::` or `/` specifier becomes path segments and matches the files whose path ends with them, by the longest tail; a wildcard matches the folder. Exactly one match gives an edge. Zero is an outside library (no edge). More than one is ambiguous: dp draws no line and says so.
   - **BMO for unresolved cases only, never the default reader.** With an LLM connected, BMO may be asked about the imports the table could not resolve. Each answer is verified against the file (the path exists, the line is there); an unverified answer is discarded. BMO may also propose component-to-file links in a draft, verified the same way (the path exists).
   - **Function ranges** (the code level) run from a definition to the line before the next definition at the same or a shallower indent, or to the end of the file. Approximate.
   - **The exact readers stay until the table matches them.** The Python tokenizer and the JS/TS reader (`pythonStatements`, `pyModules`, `resolvePy`, `resolveJs`, the `findFunctions` regexes) stay in place. The table is run beside them on the demo and on one fixture string per language; when it gives the same results (every difference listed and accepted), `scanImports` and `findFunctions` switch to the engine and the old readers are removed. They keep their names and return shapes either way.
   - **Class:** approximate throughout, with a coverage note on every use ("found by pattern; dynamic imports, injected dependencies and generated code are not seen").
10. **Code diagram filter.** A toggle "only files on a line to another element" hides files that have no import line to another element.
11. **Backtracking shows the whole file with highlights.** The highlights are the person's key-code pins, the lines changed within the window (3 commits per code file, 7, 14, 30 or n days, default 7) and the functions other steps import. The person edits the highlights by pinning and unpinning. No cache.

### What is not built, and why

- **No module, tokenizer or code path per language in the reader.** Coverage is patterns and packs (data).
- **No file roles** (test, config, build, generated, shared helper), **no hiding of shared helpers**, **no config facts** from settings files. (A pack's test folder names are a hint, not a role.)
- **No uncapped file walker, no content-hash cache.** Search has its own caps; Wave 14 hashes what it indexes.
- **No complexity, LCOM or abstractness from regexes** ([Wave 7](wave-07-metrics.md)): they need function bodies and field use, which regexes get badly wrong. LCOM only with a parser dependency, which is not in 1.0.0.

## Determinism

| Output                                                         | Class                                       |
| -------------------------------------------------------------- | ------------------------------------------- |
| Search results (whole name, other style, part of a name)       | computed: exact text matches by fixed rules |
| "Looks like a definition" marks                                | heuristic: a pattern match, shown as a hint |
| Imports, definitions and function ranges from the table reader | approximate, with a coverage note           |
| Entry-point and framework hints from a language pack           | heuristic, marked as hints                  |
| BMO's answer for an import the table could not resolve         | proposed; verified against the file         |
| Files per language per component                               | computed                                    |
| The checks on key code (file gone, name missing, moved)        | computed                                    |
| The key-code hints                                             | heuristic                                   |
| BMO's proposed key code                                        | proposed; verified for path and name, cited |
| Pinned key code                                                | the person's own choice                     |

## Owner answers

- **Q5.1, Q5.2:** search instead of reading; nothing language-specific in code. **Revised by Q5.8:** regex patterns for the major languages are wanted for reading code, so reading becomes one engine and table (part C), with data-only language packs for Python, JS/TS and Java.
- **Q5.3, Q5.4:** a small `pom.xml` and Gradle reader is built (part C). No Java sample code and no Java fixtures. Tests write small plain-text fixtures from strings into a temporary folder, one string per language, and check in no sample source files.
- **Q5.5, Q5.6, Q5.7:** no mapping of `tools.py` and similar; main files and functions of a C3 object only; no config facts; no hash cache.
- **Q5.8:** replace the existing per-language reading with regexes for the major languages. Applied as part C: line-start anchoring and one masking pass, BMO only for unresolved cases and verified, the exact Python and JS/TS readers kept until the table matches them on fixtures.
- **Highlights and backtracking:** highlights are pins, changed lines and imported functions, edited by pinning. The code-diagram toggle is built (item 10).
- **Search and definitions:** "What can we do about this?" Applied as the definition cue in item 1.
- **Vision:** feature H (codebase importing) and feature L (BMO finds and explains code).

## Part 5a as built

Built on `feat/w05a-code-search-key-code` and merged into `main` through GitHub PR #59 (merge commit `f861186`) on December 21, 2026. The plan above stays as the plan; this part says what exists and where it differs. Part 5b (the pattern table and language packs, the dot-path read allow-list, the whole file with highlights, the code-diagram toggle, files per language, `resolve-imports` and the definition cue in search) is not built. This wave keeps its file and gets no review file until 5b is built.

### What was built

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

### Differences from the plan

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

### From the reviews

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

### Limits

- Search is synchronous: one search, or one press of **Suggest files** (`GET /api/code/key` with `hints=1`), can hold the process (every project of a hub) for up to its 2 second budget, and nothing stops repeat calls. The listing runs before the first look at the clock: on disk it reads every folder until it has 50,000 files, so a tree of very many folders and few files is walked whole, and a git version lists its whole tree with one `ls-tree` (up to 128 MB and 20 seconds) and reads with one `cat-file` batch of up to 64 MB. None of that is bounded by the 2 seconds. There is no rate limit either: a signed-in Viewer can keep the server busy with these GETs, and so can a page on another site in a browser that sends no `Sec-Fetch-Site` (Safari before 16.4), though it cannot read the answers.
- When a listing hits its 50,000 cap, the code folder keeps the first files in walk order and a git version the first in sorted order (each stable).
- A path inside a skipped folder (`node_modules`, `dist`, ...) is left out of listings, but the gate has no rule against it (as for BMO).
- Moved and ok are by token occurrence only: a call to the name on the pinned line reads ok. The definition cue (5b) improves it.
- The home page card's counts leave key code out: `checkProject` is called there without a gate, and the card is cached by model version.
- The hints read every file of the element's code paths, up to the caps, to count which file names others mention. The 10,000-file and 64 MB caps of the hints are not tested (no cheap fixture); the time cut is. On a slow disk the hints, so the prompt, can differ between the preview and the run; the hash check then refuses the run as stale, which is safe.
- Planned code edits in a draft and changes on disk do not refresh the Key code section's checks while the element stays selected: the model version does not change with them.
- `dp diff`, `dp plan`, `dp roles list`, `dp users list` and `dp history` print model text without `terminalSafe` (key code included in `dp diff` and `dp plan`).
- The check that a file was not swapped for a link during one search uses the real paths that call keeps. Once it keeps 100,000 answers (a few for each file, so only in a very large tree), a later file is read without that check. A swap needs write access to the code folder and timing inside one search, and gains no more than the masked lines of the link's target.
- `dp find` ends with `process.exit` in its model search, which can cut a long piped output (`dp find --code` sets `exitCode` and lets the output drain).
- A trailing-slash pattern stays at `hosts.ts`, `connectionTest.ts` (URLs from the person's own settings), `demoSystem.ts` and `git.ts` (a fixed folder name): none takes text from a repository.
- `dp check`'s code-path warnings (and the challenge lines sent to an LLM) say whether a closed code-path folder exists ("points to X, which does not exist"). That is older than 5a; the key code lines never do.
- Pins are checked by name, not by what the name defines; `challengeLints` carries key-code lines on main only.
- A pinned path that is now a link to a file outside the code folder, or to a hidden file, reads file-missing, as the tree, the viewer and search treat it (they show it nowhere); it is not told apart from a file that is gone.
- The coding plan's details show a changed condition, data access or attachments as JSON (older than 5a); key code is in words.

### Notes for the 0.10.0 release entry

- **Added.** Code search (`dp find <name> --code`, `where <name>` in BMO, `GET /api/code/search`); key code on an element (Key code section, checks in `dp check`, dp's suggestions on request, `GET /api/code/key`, `dp.code.key`); BMO's `propose-key-code` with every row checked by dp; `--without keycode` in the export; the demo's key code and tour stops.
- **Changed.** A `GET` or `HEAD` to `/api/*` whose `Sec-Fetch-Site` is `cross-site` or `same-site` is refused (403 "Cross-site requests are not allowed."). The app, the CLI, scripts and typed addresses are unaffected; a page on another origin, another localhost port included, can no longer load dp's API answers. Text printed by `dp bmo run`, `dp find`, `dp help`, `dp context` and `dp check` shows control and direction characters as spaces.
- **Fixed.** The code viewer, the tree, the files route and the code diagram no longer show the project's `architecture/` folder or BMO's hand-off folder when the code folder holds them. The import scan no longer walks a link into the project's `architecture/` folder. A git version of a code folder in a repository subfolder listed nothing. Mapping a file to an element whose code path is `.` was refused in a draft. BMO refuses every file, and a prompt is not built, when the import intake or the ignore list is there but cannot be read.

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

## Carried over

- **Deeper code check in the coding plan.** The coding plan (`src/core/codingPlan.ts`) sees files and Python/JS/TS relative imports only. This wave checks that the plan does not regress when the table reader takes over; HTTP, queue and injection checks stay later work (planned).
- **Scan languages beyond Python and JS/TS** (Java, Go, C#) are covered by the pattern table and packs, approximately.
- **Massive codebases.** A run over the token limit is refused until the window exists ([Wave 14a](wave-14-retrieval-local-models.md), [Wave 33](wave-33-bmo-in-pieces.md)); the step-by-step rule fires above 300 source files, 5 container candidates or 2 passes. This wave adds search and key code; [Wave 20](wave-20-system-conversation.md) adds rounds; [Wave 22](wave-22-digests.md) adds digests. Enterprise scale is a planned feature ("Scalability: enterprise level"; a local project for 1.0.0).

## Stop and ask if

- A language needs its own code (a tokenizer, a parser, a branch in the engine) to reach acceptable results. The answer then is a new pattern or pack entry, or the language stays search-only; a parser is a new plan.
- Key code would need to be stored outside a `dp.*` property.
- Search would need a stored index to be fast enough (Wave 14).
- The viewer's redaction does not match `redactText`.
- The table reader's results on the demo differ from the exact readers in a way that changes the code diagram's meaning, not only its details. (The exact readers then stay.)

## Steps and agents

| #   | Step                                                                                                                                                                                                                                                                                                                                           | Agent · model                          | Files                                                                                                                                                                                                         | Done when                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor; record what the viewer masks; save the old readers' results on the demo and the fixtures for comparison                                                                                                                                                                                                                             | Explore · Haiku, then the main session | The files above                                                                                                                                                                                               | Anchors confirmed; baseline results saved                                                                            |
| 2   | Search core on the file gate: confinement, closed paths, caps, redaction, ordering                                                                                                                                                                                                                                                             | general-purpose · Opus                 | `src/core/codeSearch.ts` (new), `codeFiles.ts` (use only)                                                                                                                                                     | A closed or hidden file is never returned or counted; same input, same output                                        |
| 3   | Key code: property, cleaner, units, diff, merge, checks, hints                                                                                                                                                                                                                                                                                 | general-purpose · Sonnet               | `modelEdits.ts`, `modelUnits.ts`, `diff.ts`, `merge.ts`, `cliReports.ts`, `src/shared/types.ts`, `src/core/keyCode.ts` (new)                                                                                  | Round trip byte-stable; old files unchanged                                                                          |
| 4   | Surfaces: `where`, `dp find --code`, route, Key code section, search box, Pin                                                                                                                                                                                                                                                                  | general-purpose · Sonnet               | `src/assistant/commands.ts`, `src/cli.ts`, `src/server/routes/code.ts`, `ui/src/panels/ElementPanel.tsx`, `CodePickers.tsx`, `KeyCodeSection.tsx` (new)                                                       | Works by keyboard; results open the viewer at the line                                                               |
| 5   | BMO `propose-key-code` (and the verified suggestions for unresolved imports and component-to-file links)                                                                                                                                                                                                                                       | general-purpose · Sonnet               | `src/assistant/prompts.ts`, `tasks.ts`, `runTask.ts`, `citations.ts`                                                                                                                                          | A forged path or name is refused                                                                                     |
| 6   | **5b.** Reader: pattern table, masking pass, language packs, Maven/Gradle reader, resolver, ranges; run beside the exact readers; switch `codeMap`, scan, `unmappedCode`, coding plan and review to it once the fixtures match; the definition cue in search; the code-diagram filter; the whole-file highlights; the dot-path read allow-list | general-purpose · Opus                 | `src/core/codeReader.ts`, `codePatterns.ts`, `languagePacks/` (new, data only), `src/core/codeFiles.ts`, `codeMap.ts`, `src/import/scan.ts`, `review.ts`, `unmappedCode.ts`, `codingPlan.ts`, `codeSearch.ts` | Every difference from the baseline listed; the demo regenerated; no per-language code in the reader (packs are data) |
| 7   | Tests (not the authors of steps 2 to 6)                                                                                                                                                                                                                                                                                                        | general-purpose · Sonnet               | `tests/unit/code-search*.test.ts`, `key-code*.test.ts`, `code-reader*.test.ts`, `tests/browser/key-code.spec.ts`                                                                                              | Tests as listed below                                                                                                |
| 8   | Docs                                                                                                                                                                                                                                                                                                                                           | general-purpose · Haiku                | decisions.md, the review file (notes for the release entry, not the CHANGELOG), README, CLAUDE.md (the `codeMap.ts` description), `docs/determinism.md`                                                       | All docs updated                                                                                                     |
| 9   | Review                                                                                                                                                                                                                                                                                                                                         | main session                           | —                                                                                                                                                                                                             | `/code-review` (high) and `/security-review` (the file gate) findings fixed                                          |

Only one agent builds the UI or runs `cd ui && npm run build` at a time.

## Required in this wave

- **Routes.** `GET /api/code/search` needs the `open` permission, like the code viewer, and never returns a file hidden from the person by a role's rule (Wave 19). Key code is edited through the existing element update route (`edit`, or `draft.edit` in a draft). `propose-key-code` goes through BMO's routes and needs `bmo.run`; check `ROUTE_RULES` covers the task id. The dot-path allow-list is changed by a person with `people.manage`.
- **Hub** and **`--read-only`:** search works in both; key code edits are refused read-only; in a hub, the project's permissions apply.
- **Model data.** `dp.code.key` needs a unit, a diff label ("Key code"), merge, the change list and `dp diff`.
- **Evidence.** If the scan's evidence changes with the new reader, `schemaVersion` goes up and the output stays byte-stable.
- **Static export.** Includes key code. Does not include search.
- **Security model.** In CONTRIBUTING: search reads only what BMO may read (the viewer stays unmasked, so search is stricter than the viewer), shows masked lines, and makes no outbound call; cross-site and same-site GETs to `/api/*` are refused; the project's own folders are not code.

- **Demo.** Add key code to a few demo components (the demo tour says where), run `npm run make-demo`, commit `demo/`.

## Tests

- **Search**
  - Fixtures are written by the test into a temporary folder as strings, in several styles.
  - Whole name, other style (`parseOrder` finds `parse_order`) and part of a name, each labelled. Definition hits are marked and first.
  - Order is stable. A binary file and a file over 1 MB are skipped. A cut search says "N of M".
  - A hidden path, a `mustNotOpen` path and a path outside the code root (including through a symlink) never appear. A dot path off the allow-list is not read; one on it is read and masked; `.env` is never read; nothing is ever written under a dot folder. A file over 1 MB gets the "edit it outside dp" message (built in Wave 27, which runs first; this wave keeps the allow-list).
  - A secret-looking value in a hit line is masked. It works against a draft's planned edits and a git ref.
- **Key code:** cleaning (unsafe paths, duplicates, the cap, a path outside the element's code paths); file gone, name missing and moved; old files load and save unchanged; drafts, apply and undo carry it.
- **Hints:** each signal fires on a fixture and not on a control.
- **BMO proposals:** one valid entry, one forged cite, one name not in the file; only the valid one can be pinned.
- **Commands:** `where` with the LLM off builds no prompt and calls no backend.
- **Table reader** (one fixture string per language: Python, JS, TS, Java, Kotlin, Scala, C#, Go, Rust, C, C++, Ruby, PHP, Swift)
  - Each import form in the pattern table is found with the right specifier; each definition form is found with the right name and line.
  - A commented-out import (`//`, `/* */`, `#`) and an import-looking word inside a string are ignored; a `#include` is not treated as a comment. A pattern only matches at the start of a line.
  - Resolution: a relative import, a dotted import, a grouped Go block, a wildcard, an outside library (no edge), and an ambiguous tail (no edge, and the result says so).
  - Function ranges end at the next definition.
  - The demo's results are compared with the exact readers' baseline from step 1, and every difference is listed in the review file; the switch happens only when they match.
  - The reader's source names no single language (a test greps `src/core/codeReader.ts`; packs and patterns are data and are not checked this way).
  - A pack's files-per-language count and hints; Maven and Gradle readers on string fixtures.
  - BMO's answer for an unresolved import: a verified one is kept, a wrong one is discarded.
- **Users of the reader:** the code diagram and the unmapped-code warning work on a fixture in a language that had no reader before.
- **Browser:** search for a name, pin a result, open it at the line, remove the name from the file and see the warning. The code-diagram toggle hides files with no line to another element. Backtracking shows the whole file with highlights; pinning changes them.

## Docs

- **COD-04, COD-05 and COD-06** record the decisions (highlights, the code-diagram toggle, search, key code, the pattern-table reader and packs). Add a new decision entry for key code (`dp.code.key`), its checks, the hints and the BMO proposal task.
- **README:** find code, key code, the languages the pattern table covers. **CLAUDE.md:** `codeSearch.ts`, `keyCode.ts`, `codeReader.ts`, `codePatterns.ts`, and the revised description of `codeMap.ts`.
- **The review file** (not the CHANGELOG, which the release change writes): this wave's entries, including the list of differences from the old readers. **`docs/determinism.md`:** rows.

## Settled details

- Entry points and public interfaces (`main`, route registrations, CLI commands, queue consumers, schedulers, exports) are one small pattern per kind in the pack data. They are hints for key code, never components.
- The manifest table adds Cargo, Gemfile, Composer and .NET project files, and (new) Maven and Gradle.
- One list of source extensions replaces `SOURCE_EXT` (`codeMap.ts`) and `LANG_BY_EXT` (`scan.ts`), with a flag for "counts as source" versus "known file type".
- The rule for what matters at each level is stated in [import-design.md](../import-design.md); this wave implements it and links back, and does not restate it.

## Out of scope

- A parser, tokenizer or module for any single language.
- File roles, shared-helper hiding, config facts, language mix.
- Complexity, LCOM and abstractness from regexes (Wave 7).
- A stored index (Wave 14).

## Start prompt

```
Run Wave 05 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-05-code-search.md, and follow them: branch from main as the header says, run
the steps with the agents and models in the table, brief each subagent with files and line
ranges and the words "never run git stash, never push", run the checks, update the docs,
and commit by path. If the wave runs long, stop at the soft split point (after step 5), commit,
and tell me. Stop and ask me if a "Stop and ask if" condition is met or an answer this wave
needs is missing.
```
