# Wave 14: Local runtimes and the word index

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | **14a built** (PR #64, `8ea764b`, 2026-12-22; see "Part 14a as built" below); 14b planned. Kept in 1.0.0. Owner answers applied (questions 0.4 and 0.5; the context window rule below). No gate. **Split in two:** 14a is Part A (local runtimes, the context window, the size shown before a run) and runs in 0.10.0 before Wave 33 and Wave 15; 14b is Part B (the word index) and runs in 0.13.0. 14b's measurement is a case in [Wave 30](wave-30-review.md). 14a is ready after Wave 1; 14b is ready after Waves 1, 2 and 5 |
| **Branch**      | `feat/w14a-local-runtimes` and, later, `feat/w14b-word-index`, each from `main` after its predecessors are merged                                                                                                                                                                                                                                                                                                                             |
| **Size**        | M in all: 14a S–M (steps 2 and 4a), 14b M (steps 3 and 4b). The file stays until both parts are built; write "14a built" in the README table in between                                                                                                                                                                                                                                                                                       |
| **Release**     | **14a: 0.10.0 (with Waves 5, 33 and 15; runs before Wave 33 and Wave 15). 14b: 0.13.0 (with Waves 13, 22, 20; runs before Wave 22 and Wave 20)**                                                                                                                                                                                                                                                                                              |
| **Depends on**  | **14a:** Wave 1 only (settings, the BMO sheet, packs). **14b:** Wave 1 (packs), Wave 2 (the BM25 module built for help search); Wave 5's code search, file gate and definition patterns are reused (Wave 5 is merged by then). Code is split into chunks the same way for every language (no language modules exist). [Wave 33](wave-33-bmo-in-pieces.md) (turns and window-driven splitting) builds on 14a's window                          |
| **Owner items** | 16, 15 ([README.md](README.md#where-each-item-went))                                                                                                                                                                                                                                                                                                                                                                                          |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

1. **Local runtimes are first-class.** dp shows whether a local model runs on the GPU, offers bounded runtime settings, and supports local servers that speak the OpenAI chat API.
2. **A word index for choosing context.** BMO picks code and doc excerpts for big codebases with a BM25 word index. Same input, same ranking. Every pick is shown in the manifest.

dp itself gets no CUDA or MPS code, no vector index and no embeddings. The owner chose the word index only (question 0.5 in the questions section below) and chose local runtimes over native GPU code (0.4).

## Owner requests covered

> - Implement GPU acceleration for tasks such as LLMs or things where it is applicable with cuda/mps or commonly used things
> - What about allowing users to leverage a vector DB for faster processing of LLMs

Owner answers: "Make local runtimes first-class" (0.4) and "Do only the word indexing" (0.5).

## What exists today [Fact]

**Context selection**

- No retrieval or embedding code exists.
- Context is chosen by fixed rules: `planAsk` (`src/assistant/runTask.ts:375-474`) and `objectExcerpts` (`src/assistant/codeExcerpts.ts:272-345`).

**Providers** (`src/assistant/settings.ts`)

- Three providers: `anthropic`, `openai` and `ollama` (`:30`).
- The cloud hosts are pinned (`:37-41`, `:132-143`). Another address needs `allowCustomEndpoint`. Model names are checked against `MODEL_RE` (`:122`).
- Ollama is called at `/api/chat` with `num_ctx` and `num_predict` only, and no GPU option (`src/assistant/providerBackend.ts:475-491`).
- Host checks refuse link-local and cloud-metadata addresses, and remote hosts need https (`src/core/hosts.ts:33-51`).

**BMO rules this wave must keep**

- BMO settings live in `.dp/bmo.json` (readable only by the account that runs dp, outside git), and changing them needs `bmo.settings` (COD-08).
- The preview hash covers the provider, host and model (COD-03).
- The server has three runtime dependencies (`package.json:39-43`). This wave adds none.

**Ollama's GPU report** [Fact; docs.ollama.com/api/ps and ollama issues #8644, #19089, #19204]

- `GET /api/ps` lists the loaded models with `size` and `size_vram`, so the GPU share is `size_vram / size`.
- There is no field naming the processor.
- On some recent builds the value is reported too low.

**From earlier waves**

- Wave 1: context packs with a manifest and a budget given as an input. The evaluation set is Wave 30.
- Wave 2: a BM25 search over help sections (`src/help/`, or wherever Wave 2 put it). This wave moves the BM25 code to a shared place and reuses it.
- Wave 5, if merged: `src/core/codeSearch.ts` (exact name search on the file gate) and key code. Wave 5 has no per-language functions or types; it has a pattern-table reader (part C) whose definition patterns Wave 14 can reuse.

## Design

### Part A. Local runtimes

1. **Local OpenAI-compatible server.** A new provider kind, `openai-compatible`, for local servers that speak the OpenAI chat API.
   - Loopback only by default. Any other host needs `allowCustomEndpoint`, as today, and the same host checks apply (`hosts.ts`).
   - The preview hash covers the provider, host and model.
   - No API key is required for loopback; if one is set it goes through the credentials store (SEC-06).
2. **GPU status** in the BMO settings, read from Ollama's `/api/ps`: "GPU share about N%, as reported by Ollama". A note says the value can be reported too low. Other servers show "not reported".
3. **Bounded runtime settings.** A cap on the context size (`num_ctx`) and on how long a model stays loaded (`keep_alive`), validated against fixed limits and recorded in the run log. The preview shows them.
4. **Setup notes** per platform in README: Apple Silicon (Metal is used by Ollama by itself), NVIDIA (drivers for CUDA), and CPU only. A short "is my model on the GPU?" check that uses the status above.
5. **Context window and the size shown before a run.** One window per model, found in this order (see "Context window rule" below): the value the person typed; else a value read from a local runtime that reports it; else a small shipped table of known model ids; else "limit not set" with a warning. The BMO sheet shows the approximate size of the request against it. Tests: a window below the estimate refuses with the three facts in the message; with no window nothing is refused on the window (the budget refusal of COD-08 stays); the window changes the preview hash; the order of sources holds.

### Part B. Word index

1. **Chunks** (`src/assistant/retrieval/`):
   - docs sections, notes, decisions and library entries;
   - roles and their permissions, and comments (the same sources the packs carry, so BMO and `find` can search them);
   - attachments: text files are indexed (masked); images, PDFs and Office files are listed by name only;
   - code, split the same way for every language: at the definition lines of Wave 5's pattern table when that wave is merged (a definition starts a chunk), otherwise at blank-line blocks; a size cap per chunk; each chunk keeps its path and first line number. No language is parsed.
2. **BM25.** Identifiers are split at camelCase and snake_case, and the original identifier is kept as a term too, so a search for `parseOrder` finds both. Fixed parameters (k1, b) are written in code and recorded in the manifest.
3. **Stored** in `.dp/index/`, mode 0600, git-ignored, and rebuilt when content hashes change. A missing or stale index is rebuilt on demand.
4. **Filtered at every query** by the current intake rules and file gate, so a file closed after indexing is never returned. Excerpts are redacted like all BMO context (`redact.ts`).
5. **Using it.** `ask`, `explain` and `antipattern-review` add ranked excerpts within the code budget. The Wave 1 manifest lists each one as "found by search for …" with its rank and the terms that matched. Ties break by path, then line, so the order is stable.
   - **Offline BMO too** (COD-10). With the LLM off, a free-text question runs as `find` (Wave 2). Once the index exists, `find` also returns matching code chunks, shown as file chips that open the viewer at the line. Wave 5a's exact `where <name>` stays separate (built): it needs no index and reads the code on each call, within the search caps (paths listed, files and bytes read, a time budget, results), and its answer says when a cap cut it.
6. **Measuring it** is a case set in [Wave 30](wave-30-review.md): with and without the index. The index ships in 14b; if the measurement shows it does not help, a next step (embeddings) is a separate plan.
7. **Permission.** Building the index needs `bmo.run`; it makes no outbound call.

## Determinism

| Output                                         | Class                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| BM25 ranking                                   | computed                                                          |
| Chunk boundaries (blank-line blocks, size cap) | computed; a chunk can split a function, so chunks are approximate |
| Answers                                        | proposed                                                          |
| GPU share                                      | as reported by Ollama                                             |

## Owner answers

- **0.4:** Make local runtimes first-class. No native GPU code.
- **0.5:** Do only the word indexing. No embeddings, vector file or fusion.
- **Gate (Q14.1):** lifted by the two answers above.
- Q14.1 to Q14.5 stand. Chunks are language-neutral, and the index also serves offline BMO's free-text search.
- **Context window:** typed value first, then a local runtime's report, then a shipped table of known model ids, then "limit not set" (see the rule below). The digest budget is derived from it.
- Nothing is open in this wave.

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### 0.4 What can GPU acceleration speed up here?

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

### 0.5 What would a vector DB speed up?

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

### ★Q14.1 The gate

**Recommended.** Build this wave only if an evaluation shows BMO missing context it needed, or if you say go.

**Owner's thinking:** Answered by 0.4 and 0.5: go, for local runtimes and the word index. No gate.

### ★Q14.2 A vector DB, or a flat index?

**Recommended.** A flat index in `.dp/index/`, with no database server (see 0.5).

**Owner's thinking:** Answered by 0.5: only the word index. No vector file at all for now. The word index still lives in `.dp/index/`, with no database server.

### ★Q14.3 Embeddings

**Recommended.** Local only (Ollama). Cloud embeddings would send the whole index past the preview.

**Owner's thinking:** Answered by 0.5: no embeddings, local or cloud, in this wave.

### ★Q14.4 GPU

**Recommended.** No CUDA or MPS code in dp. Instead (see 0.4):

- local model servers;
- the GPU share as Ollama reports it;
- bounded runtime settings;
- setup notes.

**Owner's thinking:** Answered by 0.4: make local runtimes first-class, as recommended.

### Q14.5 Word index first

**Recommended.** BM25 first. Add embeddings on top only if the evaluation shows they help.

**Owner's thinking:** Answered by 0.5: BM25 only. Embeddings are not planned.

## Context window rule

One rule, shared with [Wave 33](wave-33-bmo-in-pieces.md) (which builds the turns on it) and Wave 22 (the digest budget).

1. **Where the number comes from, in this order:** the value the person typed for the model; else the value read from a local runtime that reports it (checked against a real server before it is trusted, manual test plan U27); else a small table of known model ids shipped with dp (it goes stale and needs upkeep each release); else "limit not set" and a warning. A typed value always wins.
2. **One window per model.** It counts input plus reply. The reply reserve is a stated number (shown in the settings and the preview); the output cap and the headroom are shares of the window.
3. **When the window is known**, the digest budget is the smaller of the person's setting and (window − reply reserve − the measured fixed text − 10%). The pass budget (`runTokenLimit`) stays as a ceiling. The fixed 32,000-token headroom is only the fallback when no window is known. A known window replaces the fixed 150,000-token budget refusal.
4. **A run whose estimated size is above the window is split into turns that fit** (Wave 33: chat questions, imports of C2 and C3, label suggestions); any other run is refused, as is one piece that cannot be split. The refusal names the window, the estimate and what to narrow. The estimate is approximate and the message says so.
5. **No window known: no window limit.** The sheet shows "limit not set" beside the estimate, and the budget refusal of COD-08 stays. dp never claims a limit it does not know.
6. **If a provider still refuses a request as too long**, dp says so and suggests a lower window for that model.
7. **The window is part of the preview hash**, so what was shown is what is sent (COD-03).
8. **The chat-app copy-button limit is the same number.** The chat's 24,000-token code cap and the 10-object limit are removed in Wave 33 (the object limit becomes a size-only rule with a UI ceiling of about 50).

Record this in the decision entries it edits (COD-08 for the refusal and the sizes, COD-09 for the chat limits), as the current rule.

## Part 14a as built

Built on `feat/w14a-local-runtimes` from `dfe7d7a`; merged as PR #64 (`8ea764b`, 2026-12-22). The plan above stays as the plan; this part says what exists and where it differs.

### What was built

1. **The window.** `src/assistant/contextWindow.ts` (pure): the order of sources (typed, reported, table, "limit not set"), `KNOWN_WINDOWS`, the limits (`limitsFor`), the one refusal text and the suggested lower window. `tasks.ts` has `sizeRefusal`, the one size check for a run, a handoff written, the import handoff and the CLI. `importTasks.ts` (`fitInputs`) builds an import digest again, at most three passes, until the prompt fits.
2. **The runtime.** `src/assistant/localRuntime.ts`: `reportedWindow` (`/api/show`, asked again for each preview and run) and `readRuntime` (window, loaded, GPU share from `/api/ps`).
3. **The direct backend** (`providerBackend.ts`): the provider `openai-compatible`; for Ollama `truncate: false`, `shift: false`, `num_ctx` from the estimate, one retry with twice the `num_ctx`, `keep_alive`; the refusal of an answer whose server read less than half of the prompt; "too long" replies told apart. `connectionTest.ts` tests the new provider.
4. **Settings** (`.dp/bmo.json`): `contextWindows`, `keepAliveSeconds`, and `openai-compatible` as a `provider`. The credential providers gain `openai-compatible`.
5. **Route:** `POST /api/bmo/runtime` (`bmo.settings`, project and hub).
6. **CLI:** `dp bmo set --context-window`, `--clear-context-window`, `--handoff-window`, `--clear-handoff-window`, `--keep-alive`, `--clear-keep-alive`, `--provider openai-compatible`; `dp bmo status --runtime`; `dp bmo run` shows the size line; `dp bmo eval` counts `too-large`.
7. **UI:** `ui/src/common/RequestSize.tsx` (the size line in the sheet and the chat), `ui/src/pages/BmoRuntimeFields.tsx` (the window field, **Check**), the address, model and key fields of the new provider, keep-alive, and the smaller of the two limits in the paste box.

**Public surface.** The route `POST /api/bmo/runtime` is new so the settings page can ask the runtime under `bmo.settings`. The `--provider` choice `openai-compatible` is the new provider. The flags `--context-window`, `--clear-context-window`, `--handoff-window`, `--clear-handoff-window`, `--keep-alive`, `--clear-keep-alive` and `--runtime` let a person do on the command line what the settings page does.

### Differences from the plan

- A window is also kept for the handoff and for a command, not only per model. The handoff's can be typed whatever the backend is, because the Import page and `dp scan --prompt` always write for the person's own agent.
- The reply reserve is not a setting. It is the lowest of the task's cap, `maxOutputTokens` (direct), the model's output cap and a quarter of the window, and is shown before a run, not on the settings page.
- The import digest is not computed from a formula. dp builds the prompt and cuts the digest until it fits.
- A known window takes the place of the budget refusal. The budget stays the most dp fills by itself.
- There is no separate `num_ctx` setting: the typed window is the cap. `num_ctx` itself is not in the preview or the run log; the window and the keep-alive are.
- The paste box shows the smaller of the chat app limit and the window's input limit; they are not one number.
- With no window the sheet says "limit not set" and where to type one; there is no other warning.
- `src/core/hosts.ts` did not change.
- Added: the check for a silently cut prompt, `truncate` and `shift`, the retry, `too-large` in the evaluation, and the connection test of the new provider.
- Added after the security review: another provider keeps neither the typed address nor the named credential (page and CLI), a test that sent a key to a typed address names it, and a server's texts are cleaned before `dp bmo run` and `dp bmo eval` print them.
- Added after the code review: with a small window a prompt never goes out without what it is about (code is cut to the room the window leaves, where a long file was left out whole; the first object a question names always goes in; a code task with no room for code is refused); the preview shows the refusal's own words (`tooLarge`); an answer cut off at the window's share for the reply says so; the evaluation tells a prompt it did not send from one the model's server refused or read only in part.
- Added after the final code review: the field and the flags for the handoff's own window; code left out for the intake's code budget is no longer blamed on the window.
- Added after the accessibility review: when the preview arrives the focus goes to the dialog, not to Send, so a held Enter sends nothing; a Send or **Write the files** that is off because the prompt is too large can still be reached and says why.

### How it was checked

- Unit tests: `tests/unit/bmo-window.test.ts`, `bmo-window-api.test.ts`, `bmo-small-window.test.ts`, `local-runtime.test.ts`, and new cases in `bmo-direct`, `bmo-providers`, `bmo-settings`, `bmo-command`, `bmo-eval-scorer`, `cli-bmo` and `credential-test`. Browser tests: `tests/browser/bmo-window.spec.ts`. The full `npm run ci` passed on 2026-12-22: 4,437 unit, API and CLI tests and 603 browser tests, `make-demo` left `demo/` unchanged. The canned evaluation scored all 152 answers as expected.
- Real run, measured on a local Ollama 0.40.23 with `gemma3:1b` on 2026-12-22: the results are in the U27 row of [manual-test-plan.md](../manual-test-plan.md).
- The `openai-compatible` provider was run for real only against Ollama's own `/v1`. No other local server was run. The Claude API and the OpenAI API were not called.

### Limits

- The cloud models in the table now have a known window, so their limits and preview hashes differ from 0.9.0.
- The estimate (bytes / 4) can be about 30% low.
- The check for a cut prompt misses small cuts: it looks for less than half.
- A small window can leave an import digest with almost no evidence.
- Only Ollama reports a window.
- A lower window is suggested only in the message text. After **Check**, the settings page says when the typed window is above the one Ollama reports.
- A window typed for a model or a command that is no longer chosen can only be removed by choosing it again or by editing `.dp/bmo.json`; at most 50 are kept.
- The preview hash covers the provider, host and model, as before this wave, and not the path of the address: two gateways on one host that differ only in the path have the same hash.
- The chat's 24,000-token code cap and 10-object limit were left to Wave 33, which removed them.

### Notes for the release entry

- **Added:** local servers that speak the OpenAI chat API; one context window per model, shown with the size of a request before a run; refusal of a prompt that does not fit; **Check** and `dp bmo status --runtime` for Ollama's window and GPU share; keep-alive for Ollama.
- **Changed:** Ollama is asked to refuse a prompt that is too long instead of cutting it; cloud models in dp's table have a window limit in place of the budget refusal.
- **Fixed:** a long prompt to Ollama is no longer cut or shifted without an error; choosing another provider no longer keeps the typed address, so a key cannot go to the old one.

### Notes for Wave 33

- The size of a prompt before optional items are dropped is not kept.
- A per-request handoff limit could only lower the window.

### Questions

None open.

## Stop and ask if

- Anyone asks for embeddings, cloud calls for indexing, or native GPU code. Each needs its own plan.
- The index would need a runtime dependency.
- The query-time filter cannot be applied to a chunk (for example, a source that has no path).

## Steps and agents

Part A (**14a**) and Part B (**14b**) are two runs on two branches in two releases (14a in 0.10.0, before Waves 33 and 15; 14b in 0.13.0, before Waves 22 and 20). They touch different files (only Part A touches `ui/`, one settings panel and the BMO sheet). Steps 1, 5 and 6 are done once per run, for the part being built; the Docs and Review steps of 14a do not wait for 14b.

| #   | Step                                                                                                                                                                       | Agent · model            | Files                                                                                                                                                               | Done when                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor (at the start of each part)                                                                                                                                      | Explore · Haiku          | The files above                                                                                                                                                     | Anchors confirmed                                                                                                          |
| 2   | **14a.** Part A: OpenAI-compatible provider, `/api/ps`, runtime settings, the typed context window and the size shown before a run (item 5), BMO settings UI and BMO sheet | general-purpose · Opus   | `src/assistant/settings.ts`, `providerBackend.ts`, `runTask.ts` (the size check), `src/core/hosts.ts`, `ui/src/pages/BmoSettings.tsx`, `ui/src/common/BmoSheet.tsx` | Host rules hold; the preview and hash cover the new provider and the window; the refusal follows the "Context window rule" |
| 3   | **14b.** Part B: word index, chunks, query-time filter, use in tasks                                                                                                       | general-purpose · Sonnet | `src/assistant/retrieval/` (new), `contextPack.ts`, `runTask.ts`                                                                                                    | Deterministic ranking; a closed file is never returned                                                                     |
| 4   | Tests (not the authors of steps 2 and 3): **4a** for 14a, **4b** for 14b                                                                                                   | general-purpose · Sonnet | `tests/unit/retrieval*.test.ts` (4b), `tests/unit/bmo-provider*.test.ts` and the window tests (4a)                                                                  | Tests as listed below                                                                                                      |
| 5   | Docs, per part                                                                                                                                                             | general-purpose · Haiku  | decisions.md, the review file, README (local models, GPU notes), CONTRIBUTING (security model), CLAUDE.md                                                           | All docs updated                                                                                                           |
| 6   | Review, per part                                                                                                                                                           | main session             | —                                                                                                                                                                   | `/code-review` (high) and `/security-review` findings fixed                                                                |

## Required in this wave

- **Routes.** `ROUTE_RULES` for building the index (`bmo.run`) and for the settings (`bmo.settings`).
- **Hub.** Hub-level BMO settings (COD-03). One index per project. A project's index never contains data hidden from a person by their role (it is filtered at every query, as it is by the file gate).
- **Read-only mode.** Queries are allowed; a missing index is built in memory, not on disk.
- **CONTRIBUTING security model.** The new outbound path: the OpenAI-compatible provider, loopback by default. The word index makes no outbound call.
- **Static export.** Not affected.

## Tests

- **BM25.** Deterministic ranking, ties broken by path and line, identifier splitting, and the original identifier kept as a term.
- **Query-time filter.** A file closed after indexing is never returned.
- **Index rebuild.** Triggered when a content hash changes.
- **Provider host rules.**
  - Loopback is accepted.
  - A remote host is refused without the setting.
  - Link-local addresses are refused.
- **`/api/ps` parsing.**
  - A model fully on the GPU.
  - A model with `size_vram` 0.
  - A malformed reply.
- **Runtime settings.** Out-of-range values are refused; the values appear in the preview and the run log.
- **Context window (14a).** The source order (typed, runtime, table, "limit not set"); a typed window below the estimate narrows or splits as the rule says and the message names the window, the estimate and what to narrow; no window never refuses on the window (it shows "limit not set"; the budget refusal of COD-08 stays); the digest budget follows the formula; the pass-budget ceiling holds; a changed window changes the preview hash; an invalid value is refused by the settings check; a provider's "too long" reply suggests a lower window.

## Docs

- **New decision entry:** local runtimes first-class (OpenAI-compatible provider, GPU status, bounded settings); word index only, in `.dp/index/`; no embeddings, no vector file, no database server, no GPU code in dp. Roles, permissions and comments are searchable.
- **README:** local models and GPU notes.
- **CONTRIBUTING:** the outbound path.
- **CLAUDE.md:** `retrieval/`.
- **The review file** (not the CHANGELOG, which the release change writes): this wave's notes for the release entry, one set per part.
- **Decision entries for the window rule:** the "Context window rule" above, written into COD-08 and COD-09 as the current rule.
- **`docs/determinism.md`:** rows for this wave.
- **planned_features.md:** add "embeddings on top of the word index" as an idea, only if Wave 30's measurement shows a gap.

## Out of scope

- Embeddings of any kind, a vector file or vector database, fusion of rankings.
- CUDA or MPS code in dp.
- Models running in the browser on WebGPU.
- Database servers.
- Splitting runs into turns and conversations ([Wave 33](wave-33-bmo-in-pieces.md)).

## Start prompt

```
Run part <14a | 14b> of Wave 14 of the designPerspectives plan (14a is Part A, local runtimes
and the context window; 14b is Part B, the word index). Read docs/waves/README.md, then
docs/waves/wave-14-retrieval-local-models.md, and follow them for that part only. Branch
from main as the header says, run the steps with the agents and models in the table, brief each subagent with
files and line ranges and the words "never run git stash, never push", run the checks,
update the docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met
or an answer this wave needs is missing.
```
