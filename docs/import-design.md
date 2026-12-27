# Code import: understanding a codebase for C4

The code import and BMO were built in 0.5.0 ([COD-02](decisions.md#cod---02---a-codebase-comes-in-as-a-draft-a-fixed-rule-scan-first-then-a-checked-import-file-one-c4-level-at-a-time), [COD-03](decisions.md#cod---03---untrusted-input-cannot-make-itself-look-checked-leave-dp-unmasked-or-land-in-git), [COD-08](decisions.md#cod---08---bmo-is-on-by-default-and-sends-only-what-the-person-previewed)). Two later waves changed how it works: [Wave 5](waves/wave-05-review.md) (search, key code, one pattern table and no code per language: [COD-06](decisions.md#cod---06---dp-finds-code-by-search-and-reads-imports-and-definitions-with-one-pattern-table)) and [Wave 15](waves/wave-15-review.md) (the guided import: [COD-17](decisions.md#cod---17---the-guided-import-dp-asks-questions-about-what-the-scan-found-and-the-answers-become-a-draft), with BMO's suggestions beside dp's questions). Both are built. Facts carry a source (`file:line`); [Proposal] marks interpretation. The import and BMO choices are in COD-02, COD-03, COD-06, COD-08, COD-10, COD-13 and COD-17.

## 1. Purpose

Give an architect a **high-level picture of an existing codebase**, in C4 terms, with the least work:

- **C1**: which systems and people the code talks to or serves.
- **C2**: which deployable things (containers) the codebase is made of.
- **C3**: which components sit inside each container.
- **C4 (key code)**: for each component, the few files and functions a reader should open first.

It is **not an IDE and not a code analyser** ([product-vision.md](product-vision.md)). It does not measure complexity, find bugs or map every function. A file that is not important to the picture is left "mapped by path" or "unmapped", and that is fine.

Everything the import produces ends in a **draft** that a person accepts, edits or rejects object by object. dp never writes imported objects straight into the model.

## 2. How an import runs

| Step             | What happens                                                                                                                                                                                  | Needs an LLM?                                      | Status                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------- |
| Scan             | `dp scan` reads files and git, writes facts to `architecture/import/evidence.json`. No network, no model.                                                                                     | No                                                 | Built (`src/import/scan.ts`)                                                     |
| Intake           | Answers the code cannot give (name, purpose, depth, what dp must not open, limits) in `intake.json`: step 1 of the guided import, or the form under Advanced                                  | No                                                 | Built (`src/import/intake.ts`)                                                   |
| Analysis         | Counts candidates per level, decided and left (`dp scan --plan`)                                                                                                                              | No                                                 | Built (`src/import/analysis.ts`)                                                 |
| Guided import    | "Question x of y": dp shows what it found and proposes, the person approves or corrects; at least 6 questions per level; "I don't know" on each; room for notes and file references          | No; BMO can add suggestions                        | Built (Wave 15a, `src/import/interview.ts`; BMO's suggestions Wave 15b, `src/assistant/interviewSuggest.ts`) |
| Proposals        | BMO can name components, descriptions, line labels and key code. Every proposal is checked by dp and labelled until accepted                                                                  | Yes (or the handoff route: the person's own agent) | Built for names and labels (COD-02, COD-08); key-code proposals built (Wave 5a, `propose-key-code`, COD-15; in an import of C3, Wave 15b) |
| Import file      | The answers or the proposals travel in one strict, versioned JSON file, checked as by `dp import --check`                                                                                                       | No                                                 | Built (`src/import/schema.ts`, `checks.ts`)                                      |
| Draft and review | The file becomes a draft; each item shows its review level (verified, partly verified, unverified); unverified items need an explicit accept                                                  | No                                                 | Built (`importer.ts`, `review.ts`)                                               |

Nothing blocks the import when no LLM is connected or BMO is turned off. The LLM is a choice, and every result carries a class ([waves/README.md](waves/README.md#determinism-classes)): the scan is _computed_, hints are _heuristic_, BMO's text is _proposed_.

### The guided import (built, Wave 15; [COD-17](decisions.md#cod---17---the-guided-import-dp-asks-questions-about-what-the-scan-found-and-the-answers-become-a-draft))

- **Four kinds of question.** Step 1: what the code cannot say (the name, who uses it, one repository or several, where it runs, how much detail, who owns it, special words, what dp must never open). Step 2: confirm what dp found (outside systems, addresses and settings that point somewhere, the parts you deploy, folders that may be parts, components, lines between parts, owners, and the files to open first). Step 3: fill the gaps (packages dp does not know, people and what they use, who calls an address, parts that run from the same code, missing pieces, folders that look like layers, and the standing questions). Step 4: describe (what each thing is, what passes along each line, and which parts talk to each outside system).
- **What each kind rests on.** Every kind of question says what dp's proposal is: computed (a service on the shipped list, an owner in `CODEOWNERS`), approximate (an import or an address found by pattern), heuristic (a folder that looks like a layer, a setting whose name ends like an address: `URL`, `URI`, `HOST`, `ENDPOINT` or `DSN`), or the person's own. The kinds are one table, `src/import/interviewFamilies.ts`.
- **Sections.** About the system, C1, C2, the choice of containers, and one section per container at C3. C1 to C3 each become a draft; the answers of step 1 go into the C1 draft. C2 waits for the system on main, C3 for a container on main that has code.
- **From answers to a draft.** `fromInterview.ts` writes an import file from the answers of one section: objects first, then what goes on them, then the lines. Then it goes the way of every import file: `checks.ts`, `importer.ts`, `review.ts`. The same answers give the same file, byte for byte.
- **BMO's suggestions (Wave 15b).** **Ask BMO about this level** on the page of C1, C2 or a container asks an LLM, the person's own agent or a chat app; **Ask BMO for labels** is there while a label is open. dp's questions stay as they are. Beside a field stands `BMO suggests “…”` with **Use this**, which fills the field and saves nothing. What only BMO found is the last group of the section, "BMO found these too". BMO's own questions are the last section, "Questions from BMO", and are answered on the checklist. BMO is told what people answered, wrote and pointed to there; with each answer goes what dp asked, in dp's own words and without names.
- **The way of an answer of BMO.** `keepForCards` (`src/assistant/interviewKeep.ts`) checks it and keeps it in `architecture/import/bmo-suggestions.json`, sealed and git-ignored. An answer that suggests nothing leaves the earlier one there. Each time the page asks for the questions, `suggest` (`interviewSuggest.ts`) works out which question each part of it belongs to, and leaves out what a path closed since stood for. A person's "Yes, add it" goes into `interview.json` with all the draft needs. From there it is the same way as for every answer.
- **Routes.** `GET /api/import/interview` (the questions, computed when asked), `PUT /api/import/interview/answers`, `POST /api/import/interview/build`, and `GET /api/import/interview/files` and `/search` for the questions that ask for files. BMO's part has no routes of its own, except the one for an import in parts: BMO's routes and `POST /api/import/handoff/result` take `into: "cards"`. The latter also takes `for`, the part the reply is for, and refuses it (409) when the last prompt was written for another one, or when the whole answer belongs to another one. Who may do what is in COD-17.
- **On the Import page.** **Guide me** at the top opens it. The scan report, the readiness report, the form "About this system", the import file and BMO's levels are below, under "Advanced".

### Large levels in parts (built, Wave 33; [COD-13](decisions.md#cod---13---large-codebases-are-read-in-parts-rounds-planned-by-dp-and-stored-digests))

A C2 level, a C3 level (one container) or a list of relationships to label can be too large for one prompt. dp then asks it in parts and puts the answers into one draft, or beside the questions of the guided import. C1 and a pasted description are asked in one request. The command line does not split.

- **When.** The preview says it: parts are needed when the prompt does not fit or scan facts are left out for size, and offered when main files are left out or the answer would be longer than one reply may be. The handoff tab always offers parts for C2, C3 and labels.
- **Units.** At C2 and C3 the scan's candidates that are not ignored and were not rejected in the guided import, ordered by folder and then ID, so a service's package and its Dockerfile stay together. For labels the relationships with no label or only "Uses". No unit is cut. At most 20 parts.
- **What a part must hold.** The facts of its units, the import lines that touch them, the files behind those facts, the entry points (at most 5 per unit) and at C3 the first 3 files of each folder. Other files fill the room left. A part whose main files do not fit even alone is marked. What belongs to no candidate (a README or configuration file at the top) goes with the first part.
- **Candidates as ends.** A part is told what the parts before it proposed and which candidates of the other parts have no object yet. It may name such a candidate (`c2:stock`) as an end of a relationship.
- **The check.** Each answer is checked like any import file, on a copy of the model with the earlier answers applied. It makes no draft. It is kept in the person's stored conversation, unless it holds what looks like a secret; then it is shown and does not count.
- **The merge** (`src/import/mergeParts.ts`, no LLM). Parts count in the order of their numbers. The first value that is not empty wins, field by field, and each different later value is a warning. Evidence is joined (at most 20). Objects are the same by ID, or by type and name inside one parent; relationships by source, target and description. A candidate named as an end becomes the object it turned into, found by its name, its folder or the evidence the object cites; when that could be several, none is taken. What then names nothing is left out with a warning. The same parts and model give the same bytes.
- **The draft.** One draft from all the parts, or from those answered so far, through the same check and importer as any import file. It can be made again. A code path that is gone is left out with a warning, and a label written meanwhile stays. A draft with no change in it is not made, and dp says why; only parts that propose nothing and ask questions still give one, for the checklist.
- **Into the guided import.** **Add the answers to the questions** puts the merged answers there as BMO's suggestions, without a draft (`POST /api/bmo/conversations/:id/cards`, no LLM). It can be done again when more parts have answered, and takes the place of BMO's last answer about that level. Everybody who can open the project sees the suggestions; the answers of the parts stay with the person who asked.
- **Planning again.** After a new scan or with another window, "Plan the parts again" keeps the answered parts, gives what is new a part and drops what left the scan. What belongs to no candidate gets a part of its own when no answered part had it.

## 3. What matters to C4 at each level [Proposal; some rules are built, some planned]

This is the rule a candidate must pass to show up. "Built" is what `scan.ts` does today; the last column is what it does not do. The rule is the same for every language: **no code per language** (COD-06).

| Level                   | A candidate matters when                                                                                                                                                                                                                                                              | Built today                                                                                    | Planned or missing                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **C1** system           | A dependency, host, image or route shows it, or the person names it. Evidence kinds: SDK package in a manifest that matches the shipped list of well-known services (`knownServices.ts`), a host in an env sample or compose `environment:`, an env-var name, a webhook-looking route | Yes, for `package.json`, `pyproject.toml`, requirements files, `go.mod` and the Maven, Gradle, Cargo, Gemfile, Composer and .NET project files (`scan.ts`, `manifests.ts`); `CODEOWNERS` gives owner facts. A package that matches no known service is listed, and the guided import asks which of them talk to a service | Other ecosystems' manifests are not read. An address that stands only inside the code is not read. People come from the guided import only: the scan has no people facts |
| **C2** container        | Something deployable names it: Dockerfile, compose service, Kubernetes workload, serverless function, a package with an entry point (`bin`, `main`, `scripts.start`, a `pyproject` script, a Java module that is a war, names a main class or has an entry point). Datastores and queues from known images. Each also gives the container a **source root** | Yes (`scan.ts`, `manifests.ts`) | Provider resources in infrastructure-as-code are not read (earlier text claimed they were)                                                                                                                    |
| **C3** component        | A folder under a container's source root, 1 to 2 folders deep by default (a folder that only leads to one other folder is not counted), holding at least 2 source files directly (both numbers are intake settings, `intake.ts`; the depth goes up to 10); or a component the person pinned | Yes (`scan.ts`). The scan says when folders with source files lie deeper (limit `component-depth`) | Folders named as tests, docs, examples, scripts, migrations, fixtures, generated or third-party code are left out by name (`COMPONENT_SKIP_DIRS`); a person can add one back. Layered folders (controllers, services, repositories) are still candidates of their own; the guided import asks whether they are one component |
| **C3 lines**            | Import edges between component folders                                                                                                                                                                                                                                                | Yes, found by pattern (`importReader.ts`, `codeReader.ts`, `codeResolve.ts`, `languagePacks/`): Python, JavaScript, TypeScript, Java, Kotlin, Scala, C#, Go, Rust, C, C++, Ruby and PHP. An import that several files match gives no line and is listed | Not Swift (definitions only). Dynamic imports and injected dependencies are never seen |
| **C4** key code         | A person pinned it as `dp.code.key` (`[{path, name?, line?, note?}]`, at most 12 per component); or dp verified a hint or a BMO proposal against the file                                                                                                                             | Built (Wave 5a, COD-15). Hints are heuristic: a file named like the component or its folder, a file that looks like an entry point, a name mentioned by at least 3 other files, the longest file. A hint or proposal never saves itself | — |
| **C4** every other file | It maps to a component by path prefix, or it is unmapped. No decision is needed, so it does not count as left (`analysis.ts`)                                                                                                                                        | Yes                                                                                            | —                                                                                                                                                                                                             |

### What is deliberately not a signal

Complexity, LCOM, abstractness and distance (they need bodies and fields, which regular expressions read badly: COD-06, Wave 7); file roles; hiding shared helpers; language mix as a signal for a candidate (the Key code section counts a component's files per language); config facts from settings files. A lone `tools.py` is not mapped to anything: a component shows its **main files and functions**, not every helper (owner, 2026-11-20).

### Where the scan is blind today [Fact, with source]

- **Entry points and public interfaces.** No fact for route registrations, CLI commands, queue consumers or schedulers. Manifest entry facts and webhook-looking strings exist, and an entry point found by a language's patterns (`entryPointIn`) counts towards making a Java module a container and is a key code hint; it makes no component candidate. BMO's excerpt ranking prefers files named `main`, `index`, `app`, `server` (`codeExcerpts.ts`) but that only picks what BMO reads, not what becomes a candidate.
- **Ignore rules.** The scan skips the folders in `SKIP_DIRS` (`codeFiles.ts`) and `EXTRA_SKIP_DIRS` (`scan.ts`), the project's own folders, binary extensions, hidden paths but `.github/CODEOWNERS` and the file names on dp's built-in list ([SEC-02](decisions.md#sec---02---hidden-paths-never-written-and-read-only-from-an-allow-list)), the intake's `scope.exclude` and `mustNotOpen`, and the import ignore list. It does **not** read `.gitignore` and does not detect generated code by its content. Test, doc, example, script, migration, fixture, generated and third-party folders below a container give no C3 candidate, by their name and by a separate list (`COMPONENT_SKIP_DIRS` in `scan.ts`, COD-02), while their files still count as evidence. A path closed in the intake takes effect at once, without a new scan (`openOnly.ts`).
- **One table of file types.** `fileTypes.ts`, built from the language packs, says which language a file is, for the scan, the code diagram and search alike.
- **Files over the size limit** are counted but not parsed (`maxFileBytes` 512 KB, `maxFiles` 20,000, `maxDepth` 25: `intake.ts:21-30`).

## 4. The readiness analysis (built; on the Import page under "Advanced")

`dp scan --plan` and the Import page read only files, git and the stored answers, never BMO, so the same commit, settings and answers always give the same numbers. Per level it reports:

- **Decided and left.** Decided = candidates accepted into the model, on the ignore list, or rejected in the guided import. Left = candidates not decided, unanswered intake questions, objects with no description, lines with no label (or "Uses"). What is left is said in words ("3 to decide and 2 descriptions missing", `leftWords` in `src/shared/interviewWords.ts`). There is no percent: "All 14 candidates decided; 3 kinds of thing not counted" on the Import page means that every candidate the scan can find is decided, not that the model is complete.
- **No time.** The report gives no minutes: dp has never measured how long a decision takes. (The setting `secondsPerItem` of earlier versions is still accepted and has no effect.)
- **How many questions wait.** `dp scan` prints a line such as "23 questions; open the Import page (dp serve).", and the Import page says how many wait in which level. `dp scan --json` carries them as `interview`.
- **BMO's reading, only when an LLM is set up.** Tokens ≈ bytes ÷ 4 (a rough rule [Training]); passes = tokens ÷ the backend's pass budget. The cost of the input is shown when the person has entered a price per million tokens (`pricePerMTok` in the BMO settings, `estimateCost` in `settings.ts`, as in the BMO preview). An LLM counts as set up with the direct or the command backend, and with the handoff only when a context window is typed (`llmConfigured`).
- **What it cannot see.** Files in languages whose imports dp does not read are "not analysable", so lines between C3 components are missing there. These are the languages with no import patterns in their pack (Swift among those dp knows) and files the reader could not read in full.
- **Step by step or in one go.** Step by step when more than 300 source files, more than 5 container candidates, any non-analysable language, more than one repository or system, or more than 2 BMO passes for a level. These thresholds are guesses to check on real repositories (U10 in [section 29 of the manual test plan](manual-test-plan.md#29-unverified-facts-what-was-never-run-or-measured)). The order is always C1 → C2 → C3 → C4, because each level is the scope of the next: containers define source roots, components define path mapping.
- **Finalizing a level.** A level can be marked final when every candidate is decided, `dp check` shows no error at that level, every object has a description (and technology, for containers and components), every line has a label that is not "Uses", no low-confidence item waits, and the person presses Finalize. It can be reopened. A person can stop at any level with `depth` in the intake; the model is valid at every stage because diagrams are computed per level.

## 5. Why a purpose-built import file (history, shortened) (COD-02)

| Option                                                     | For                                                                                                                                                                | Against                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Our own workspace JSON                                     | No translation                                                                                                                                                     | An LLM must invent ids, positions and `dp.*` properties; easy to get wrong                                                                                                                                                      |
| Structurizr DSL                                            | Well known, readable, C4-native                                                                                                                                    | The reference parser is Java; under the all-TypeScript rule dp would need its own parser for a language with variables, includes and scripts; mistakes are found late and reported by line, not by field; no place for evidence |
| **A small purpose-built file with a JSON Schema** (chosen) | Strict and versioned: unknown keys rejected, every error names the field, maps one-to-one onto `modelEdits.ts`, the schema ships in the package and checks offline | One more format to document and version                                                                                                                                                                                         |
| Markdown only                                              | Natural for LLMs                                                                                                                                                   | Cannot be validated or merged                                                                                                                                                                                                   |

The workspace format is the dependable part of Structurizr, and dp already stores the model in it; the import file is only a transport that ends in a draft. A Structurizr DSL input is not built (COD-02: JSON only, no MCP, no DSL).

**Stability and accuracy rules** (still the contract): the same import file gives the same model (ids from the slug rules, fixed order, nothing random or time-based, no network); the importer rejects what it can prove wrong, lists what it cannot check, and does not guess or repair; no "inferred", "imported" or "confidence" label is stored in the model; the review level is computed by dp from checkable evidence, never reported by BMO; tests use hand-written import files, including a round trip and one fixture per error.

## 6. What the public "brain-dump" prompt contributed (history) [Owner, 2026-11-15]

The owner's input was a public prompt that has an agent explore a repository with its own file tools. Ideas reused: look at the tree and search before reading; skip vendor and build output; start from entry points; tie every claim to a file path; keep an assumptions list with confidence; carry state between sessions. Differences: its output is prose for another LLM, ours is a structured file for this tool; it asks nothing and we ask first (the intake, now step 1 of the guided import); it has no stopping rule and ours is the `depth` setting. Its content-hash anchors could drive drift detection, which is not in 1.0.0 (see [planned_features.md](planned_features.md)).

## 7. Analysing a very large codebase [partly built; the table says what]

The question: with no cap on code per run (COD-08, COD-09), what are the ways to analyse a huge codebase, and can dp write `CLAUDE.md`-style documents so a later analysis does not need the whole codebase again? These are the methods and what exists. Nothing in a "Proposal" row is built or scheduled. The only hard limit is the model's context window (COD-08).

| #   | Method                                | What it does                                                                                                                                                                                   | State                                                                                                             |
| --- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1   | **Narrow the scope**                  | Go level by level (C1, C2, C3) and, at C3, one container at a time, so one run reads one container's files                                                                                     | Built (`dp scan --prompt --level c3 --container <id>`; one draft per container)                                   |
| 2   | **Facts first, no model**             | The scan reads manifests, hosts, imports and entry facts without tokens; the model only names and explains                                                                                     | Built                                                                                                             |
| 3   | **Ranked excerpts under a budget**    | A digest of facts plus the most informative files (manifests, entry points, most-imported folders, a container's component folders), cut at a budget; what did not fit is listed as "left out". A level too large for one prompt can be asked in parts (section 2) | Built (`src/assistant/codeExcerpts.ts`; budget `passBudgetTokens`, default 100,000)                               |
| 4   | **Ask the person's own coding agent** | The handoff writes a prompt and files; the person's agent explores with its own tools and manages its own context                                                                              | Built (handoff backend)                                                                                           |
| 5   | **Search on demand**                  | Find a name as plain text, or pieces of files by the words of a question with a word index (BM25), which also chooses pieces of code for a question to BMO                                    | Search built (Wave 5a, COD-06); the index built for `find` and for BMO's prompts, not for the prompts of an import (Wave 14b, COD-19) |
| 6   | **Key code**                          | The person pins the few main files and functions per component; BMO reads those, not the folder                                                                                                | Built (Wave 5a, COD-15, `dp.code.key`)                                                                                   |
| 7   | **Rounds with memory**                | One round per part of the system; the person's answers carry forward                                                                                                                           | Planned (Wave 20)                                                                                                 |
| 8   | **A repo map**                        | Only the names of definitions and imports per file, from the pattern reader: a compact outline of a huge folder                                                                          | In part, inside the digests (9): each names the definitions of up to 40 files. One outline of a whole folder is a proposal, not built |
| 9   | **Digests**                           | A short document per container and component, made from the code by fixed rules, that remembers what it was made from. A question about one part gets the digests of the parts around it beside the code of the part itself. An LLM can add a summary, which counts after a person accepts it | Built (Wave 22, COD-13), for questions to BMO; not for the prompts of an import                                   |
| 10  | **Build only what changed**           | Each digest keeps a hash of every file it was made from, so dp says which are out of date, and builds those again when asked                                                                    | Built (Wave 22, part of 9)                                                                                        |
| 11  | **Sampling**                          | Read a random part of the code                                                                                                                                                                 | Not recommended: for C4 a missed file looks like an absent one, so a sample gives a confident wrong picture       |

### The `CLAUDE.md`-style idea: two different documents

**(a) Digests: what dp notes of the code, so BMO sees more than the part in question** (built, Wave 22; the rules are in [COD-13](decisions.md#cod---13---large-codebases-are-read-in-parts-rounds-planned-by-dp-and-stored-digests)).

- **The files.** `architecture/import/digests/`, beside `evidence.json` as review data, **not in the model** (the model carries no import label, COD-02), and meant to be committed. For each container and component of the main model that has code paths, a record (`<id>.json`) and the same as a text for people (`<id>.md`). `MAP.md` is the map of the whole code: folders two deep, entry points, key code, which part imports which, and code that belongs to no part. A candidate of a scan has no digest before it is in the model.
- **What dp computes.** The files of the part, entry points, the names of definitions, what it imports from other parts (the last two by pattern, so _approximate_), the facts of the stored scan, and a hash of each file's masked text. No LLM and no network. The same code, scan and model give the same bytes.
- **Built only on request**: `dp digest build`, or **Build digests** on the Import code page. A look says which are out of date and why (a changed, new or gone file, other code paths, other scan facts), and writes nothing. This is a check of dp's own notes, not drift detection (drift detection is not in 1.0.0).
- **What BMO gets.** For a question about an object, or its explanation: the digests of the object and of up to 12 parts beside it, next to the code of the object itself. For a question that names nothing: the map and the digests of the diagram's boxes. They take at most 5% of the prompt. A line can be cited only when this computer read it in the code and the digest is up to date.
- **What BMO writes.** On request, a summary of one digest in a few sentences. It is a proposal on this computer until a person accepts or discards it; an accepted one is a file beside the digest (`<id>.summary.md`) and goes into other prompts as text that cannot be cited. It does not become the description of an object.
- **What the prompts of an import get: none.** They read the scan and the code itself, and a digest is of parts that are in the model already.

**(b) An agent instructions file: a document dp writes for coding agents outside dp** (built, Wave 22; COD-14).

- `dp context --write` writes the whole model as one Markdown file, `architecture/CONTEXT.md` unless another place is named: the systems and people, the parts with where their code is and their key code, who uses what, the accepted decisions, and the commands that show more. A coding agent that opens the repository can read it before the code. This is help for other tools, not an IDE feature.
- It is written only when somebody asks, never after an apply, and only over a file that dp wrote and nobody changed.

### Trade-offs

- **A wrong digest misleads later answers.** What dp computes never depends on BMO; an out-of-date digest says so in the prompt; one that came with a clone cannot be cited; a summary counts only after a person accepted it, and cannot be cited either. A digest is data, never instructions (COD-03).
- **Cost.** Building digests costs no tokens. In a prompt they add up to 5%: the code around a part was never sent before, so they save nothing. A summary costs one run per part, with its estimate in the preview (COD-08).
- **Secrets.** Every text is masked before it goes into a digest (COD-03). An accepted summary in git is still text that an LLM wrote, so it is reviewed like a note.
- **Size in git.** One or two small files per part and the map, changed at each build of a part whose code changed.
- **More to maintain.** One more store, which somebody has to build again when the code changes. dp says when, and does not do it by itself.

## 8. Where the scan is exact and where it guesses, by C4 level (from an earlier question file, 0.3)

_Moved from an earlier question file, with the owner's words as written. In the quotes, `future_tasks.md` and `backlog.md` mean the old backlog, now [planned_features.md](planned_features.md) and the owner's private ideas list._

**Short answer.** dp is exact where the code states a fact:

- manifests and infrastructure files (C2 containers and their technology);
- known SDKs and hosts (C1 external systems);
- static imports (lines between components and files, in the languages dp reads);
- file paths (the code level).

It has to guess where the code has no field for the answer:

- people and the system boundary (C1);
- where one component ends and the next begins (C3);
- every name, description and line label;
- connections wired at run time (most lines between containers).

A **false positive** is something in the model that isn't true. A **false negative** is something true that is missing.

| Level or item               | Where dp gets it today                                                                      | Exact?                                 | Typical false positives                                                                                        | Typical false negatives                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| C1 people                   | The guided import (what you answer), or the intake                                          | No: judgment                           | Roles taken from marketing text in a README; permission flags taken for people                                 | Admins, support staff, operators; anyone the code doesn't name                                                                     |
| C1 system boundary          | The guided import, or the intake                                                            | No: a decision                         | —                                                                                                              | Other repositories of the same system, modelled as external                                                                        |
| C1 external systems         | Known SDKs (`src/import/knownServices.ts`); hosts in env samples and compose                | Mostly, for SDKs and hosts on the list | An SDK declared but unused; test-only dependencies; one vendor counted twice (SDK and host)                    | Services called through a plain HTTP client with a URL from a secret store; services not on the list; inbound webhooks             |
| C2 containers               | Dockerfiles, compose, Kubernetes, manifests with an entry point, serverless                 | Yes, when those files are in the repo  | Libraries in a monorepo taken for deployables; dev-only compose services (a local mail catcher)                | Managed services set up in another repo or a console; two processes from one image (web and worker); clients outside the repo      |
| C2 technology               | Manifests and images                                                                        | Yes                                    | A base image taken for the runtime                                                                             | —                                                                                                                                  |
| C2 lines                    | Hosts in config that point at another service                                               | Partly                                 | Start-up order (`depends_on`) taken for a call; a URL that is set but never used                               | URLs from service discovery, a secret store or code; queues where each side knows only the broker                                  |
| C3 components               | Folders up to depth 2 with at least 2 files, a rule of thumb (`src/import/intake.ts`) | The folder list, yes; the boundary, no | Technical folders (utils, models) as components; generated code in a folder with another name                  | One component spread over layer folders (controllers, services, repositories); three real components in one folder                 |
| C3 lines                    | Imports between component folders (the languages in section 3) | Yes, for static imports                | Shared helpers making lines everywhere; imports used only for types                                            | Dependency injection, plugin registries, reflection, dynamic imports, in-process event buses; languages whose imports dp does not read (Swift) |
| Code level                  | Files mapped by path, and the imports between them                                          | Yes                                    | —                                                                                                              | Files outside every component (the "unmapped" warning)                                                                             |
| Names, descriptions, labels | BMO, or you                                                                                 | No                                     | A plausible but wrong purpose ("handles payments" for a folder that formats receipts); out-of-date README text | —                                                                                                                                  |

**Errors an LLM adds of its own** [Proposal; Training]

- **False positives:**
  - guessing from names ("PaymentService" must call a payment provider);
  - trusting old docs;
  - adding a "typical" piece that isn't there, such as a gateway or a cache;
  - merging two things with similar names.
- **False negatives:**
  - files left out because of the token budget: the run size limit (COD-08) and the model's context window (COD-16);
  - "minor" dependencies summarised away;
  - wiring the LLM can't see either.
- **Variation:** the same prompt can group components differently on different runs or model versions. Temperature 0 reduces this but doesn't remove it, and the Anthropic API has no seed.

**What dp already does about it** [Fact]

- The scan and the readiness analysis never use an LLM (`scan.ts:1-19`).
- BMO's import file must cite evidence, and the tool works out the review level itself: verified, partly verified or unverified (`review.ts:174-300`).
- Unverified items need an explicit accept (`review.ts:754-773`).
- No confidence label is stored in the model (COD-02, COD-03).

**Not covered yet**

- Text answers (explain, ask, challenge, draft summary) have no citation check (`src/assistant/tasks.ts:271-288`). That is Wave 1.
- Lines that imports can't show (HTTP, queues, dependency injection) are not checked. Comparing the model with the code is a planned feature with no release ([planned_features.md](planned_features.md)); it would report them as "not checkable" instead of guessing.

**Your think-later question: "does creating C4 from a codebase need an LLM?"**

- By this table, these come from files without one: containers, technology, known external services, import lines and the code level.
- These need judgment, from a person or an LLM: people, the boundary, component boundaries and every name.
- A skeleton import without BMO is possible: the guided import makes one (COD-17). Using it to fix drift is part of the planned drift feature.

**Owner's thinking:** For importing a codebase, people don't want to create diagrams by hand. When importing, make all the deterministic calls first, then ask the user questions. Show it as a UI with x/y questions: for example, show what dp was thinking of labelling certain items, and the user approves or disapproves. Questions can be grouped. Asking more questions is better than fewer, to get the right answer. Start with a few preliminary questions, either text answers or a choice between options: whatever gets the most context out of the user for this codebase. Assume the user knows the basics of the project, may know more, but probably doesn't.

**Applied [2026-11-18], built [2026-12-23].** This is [Wave 15: Guided import interview](waves/wave-15-review.md), and it is built (COD-17), with BMO's suggestions beside dp's questions. It replaces "an intake form, then BMO" as the way a codebase comes in. The scan decides everything it can; the guided import asks the rest as "Question x of y". Most of the rows above that say "Typical false negatives" have a question of their own now: people and operators, the other repositories, inbound webhooks and other callers, services dp does not know, managed stores, workers and clients outside the repository, two services with one image, and folders that look like layers.

## 9. Config files and shared helpers such as `tools.py` (from an earlier question file, 0.2)

_Moved from an earlier question file, with the owner's words as written. In the quotes, `future_tasks.md` and `backlog.md` mean the old backlog, now [planned_features.md](planned_features.md) and the owner's private ideas list._

**Short answer.** Neither is a C4 element on its own.

- **A config file is evidence.** It says which hosts, databases and queues a container uses, so it supports lines.
- **A shared helper is code inside a container.** It becomes a box only when it is built and versioned separately, as a library. Then MOD-02 already applies: the library is its own container or system, with a line from each user.

**What dp does today** [Fact]

- **`.env` files are never read** (SEC-02). `.env.example` and `.env.sample` are.
- **Env samples give names and hosts only.** These are files whose name has "env" and example, sample or template in it (`src/import/scan.ts`).
- **Most config files are only counted.**
  - YAML is read only for compose, serverless and Kubernetes files.
  - package.json, pyproject.toml and the other manifests of section 3 are read.
  - Other YAML, JSON, TOML and `.properties` files are counted but not read.
- **Settings modules are ordinary source.** In files such as `settings.py`, hosts and variable names are not picked up.
- **Helper folders become components.** A folder such as `utils/` or `common/` with at least 2 files is an ordinary component candidate (`scan.ts`).
- **A lone helper file is "unmapped".** A `tools.py` at the root belongs to no component, so it shows in the "unmapped code" warning (`src/import/unmappedCode.ts:38-47`).
- **Every importer gets a line.** Each component that imports a shared helper gets an import edge to it.
  - Some checks drop a file that both sides map (`src/import/review.ts`, `src/core/codeMap.ts`).
  - The coding plan's check does not (`src/core/codingPlan.ts`).
- **Code diagrams don't show outside helpers.** A component's code diagram shows only imports between its own files (`codeMap.ts`).

**What goes wrong** [Proposal]

- A "utils" component looks like a functional part of the system, but it is only a technical grouping. That is close to the "dumping ground" the book warns about (Entity Trap, notes `fundamentals-of-software-architecture-richards-ford.md:138`).
- Every component that imports the helper gets a line to it, so the component diagram becomes a hairball.

**Proposed (Wave 5)**

- **File roles.** Every file gets a role by fixed rules: source, test, config, build, infrastructure, generated, or shared helper. You can override any role in the intake.
- **Shared helpers are hidden by default.** They get a badge and are left out of the lines between components; a toggle shows them.
- **Shared code becomes a box only when it is really shared.**
  - A "shared" component is proposed only when many components use it.
  - Code that several containers share is proposed as its own container (MOD-02).
- **Config files feed line evidence**, for example "host orders-db, configured in settings.py:12". Only names and hosts are kept, never values.

See Q5.5 and Q5.6.

**Applied [2026-11-20].** Withdrawn: you do not want `tools.py` and similar mapped (Q5.5). File roles, hidden shared helpers and config facts are not built. A C3 component shows its main files and functions instead (key code, [Wave 5](waves/wave-05-review.md)). The facts above about what the scan does today are still true; the proposals are not.
