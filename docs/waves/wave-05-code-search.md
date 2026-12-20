# Wave 05: Code search, key code and one pattern-table code reader

|                 |                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | dp searches code as plain text, a component's main files and functions are pinned, and one **regex reader** (a table of patterns plus language packs that are data only) takes over reading code, kept beside the exact readers until it matches them on fixtures. Not split or held: 5a and 5b are one wave. Ready to run after Waves 1 and 2 (2b) |
| **Branch**      | `feat/w05-code-search`, from `main` after Waves 1 and 2 are merged                                                                                                                                                                                                                                                                                  |
| **Size**        | L. Soft split point if the wave runs long: 5a is search and key code (steps 2 to 5); 5b is the reader and language packs (step 6)                                                                                                                                                                                                                   |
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
- Code files: 1 MB is the size limit for reads and writes. A larger file gets a message naming the size and saying "edit it outside dp" (built in [Wave 27](wave-27-small-batch.md); a read-only head-and-tail view comes later).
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
- **Security model.** In CONTRIBUTING: search reads only what the viewer can read, shows masked lines, and makes no outbound call.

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
