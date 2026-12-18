# Wave 01 review: Grounded BMO answers

|                       |                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------- |
| **Wave**              | 1, Grounded BMO answers                                                               |
| **Release**           | 0.8.0 (with Waves 30, 2, 25)                                                          |
| **Branch**            | `feat/w01-grounded-bmo`, from `main` at `8e54c7e`                                     |
| **Merge**             | not merged yet                                                                        |
| **Size**              | planned M–L; built L (52 files, about 5,500 lines added, most of them tests)          |
| **Real-run gate**     | passed, 2026-12-18, through the handoff route (see "The real-run gate")               |

## What was built

**Templates (feature L; COD-10).** `src/assistant/prompts.ts` is a registry of fixed templates, one per situation: `explain-object`, `explain-relationship`, `explain-diagram`, `ask`, `challenge`, `draft-summary` (version 2), `decision-from-draft`, `import-level`, `describe-to-model`, `suggest-labels` (version 1). Each has an id, a version, its system text builder, its block order, its budget shares and its answer schema. `PROMPT_VERSION` is 2.0.0. The preview (`BmoPreview.template`), the handoff (`handoff.json`, the `prompt.md` heading) and the run log carry `id@version`. Templates live in code only; a test ties each `id@version` to the hash of its system texts, so a wording change without a version bump fails (`tests/unit/bmo-core.test.ts`).

**Context packs (COD-11).** `src/assistant/contextPack.ts` (new) builds the data blocks of every prompt: the manifest first (what each block holds and what was left out, with the reason), then a fixed order; each block has a share of the budget as a cap; items are placed whole by rank; the same input gives the same bytes. The budget comes from the settings (`runTokenLimit` minus the system text); the 24,000-token code cap of `ask` is passed in, not written in the pack. A visibility-rule input is in place (empty until Wave 19); hidden items never enter a pack and the manifest never names them. Markdown docs under the code root enter through the file gate, by rank or by a `docs` selector (at most 5 paths, API only). Decision records about the object are added, with their deciders and date. Screen parity: `PACK_FIELDS` covers every `dp.*` key and the core fields; fields that may hold secrets (`dp.sensitive`, `dp.details`, `dp.run.url`, `dp.ui.url`, `url`, `dp.links`, sample payloads) are named as left out on purpose; comments, sticky notes and attachments are named as not carried yet.

**Citation contract and check.** Text tasks answer `{statements: [{text, cites: [{kind, ref, lines?, quote?}]}], unknowns: [...]}` (kinds model, file, decision, note, doc, fact; `CITED_TEXT_SCHEMA`), checked by `validateCited` in `src/assistant/tasks.ts`. `src/assistant/citations.ts` (new) checks every cite against the pack that was sent, after redaction: the object was in the material and in this version, the file and lines were sent, the quote is found inside the cited item (`findIn`, now exported from `src/import/review.ts`), the decision, note or fact exists. Statements are cited, partly cited or general (shown), or no citation or bad cite (held back under "N claims without a valid citation"). Whether a statement refers to a thing is matched by fixed rules (names, ids, paths, decision numbers, numbers in the pack, and count claims such as "three containers", by the owner's answer of this session).

**Answers in the UI and the CLI.** `ui/src/common/BmoAnswer.tsx` (new) shows the label "BMO · model · N of M statements cited · not checked by a person", the statements with cite chips, the held-back claims behind a toggle and "BMO asks". Chips are buttons that use only the target the server resolved: reveal the object, open the code editor at the cited lines (`FileEditor` takes `lines`), or open the decision. The preview names the template, the diagram and lens used, and what was left out. Earlier chat turns are sent back as their shown statements only. `dp bmo run` prints the statements with cite marks on stdout and the label and held-back claims on stderr.

**Sampling and the run log.** `samplingFor` in `src/assistant/providerBackend.ts`: Ollama gets temperature 0 and seed 1; OpenAI gets them only for the `gpt-4o` and `gpt-4.1` families; the Claude API gets neither (see "Differences"). The run log records the template, the prompt version, the sampling, the conversation id, the pack (hash, blocks, left out) and the citation counts, in a fixed key order.

**Redaction keeps the line count.** `src/assistant/redact.ts`: each line of a masked multi-line block (PEM, XML attribute and element values, Bearer over a line break) is its own mask line, and a change of line count refuses the file, so excerpt line numbers and chips match the file.

**The gate script.** `scripts/bmo-handoff-gate.ts` (not shipped): `write` builds a text task's handoff for a project, `check` runs `runBmo` with the handoff backend and prints the checked answer (`DP_GATE_JSON` writes the whole result).

**Docs.** `docs/determinism.md` (new): the four classes, the per-level table (from `docs/import-design.md` section 8), a row per feature, what dp computes first for each BMO task. Decision entries COD-09, COD-10 and COD-11 state the current decision (`docs/decisions-history.md` has the rows). The security model in `docs/CONTRIBUTING.md` ("Citations stay inside dp"), `.claude/CLAUDE.md`, `README.md`, `docs/README.md`, `docs/planned_features.md` (A29), `docs/manual-test-plan.md` (MT-DRAFT-299 to 308, U1, U3), and the demo tour (stop 15).

No route, permission, command, flag, exit code or `dp.*` key was added: `npm run surface:check` matches without an update.

## How it was checked

- `npm run ci` (the full run, after the last code commit): all checks passed in 193 s, including 343 browser tests (Chromium, WebKit for the export), the unchanged `static/`, `static-export/` and `demo/`, and the package check.
- Tests added: 118 (`tests/TESTS.csv`, 1,619 to 1,737 rows). New files `tests/unit/bmo-pack.test.ts` (35), `bmo-citations.test.ts` (38), `bmo-providers.test.ts` (27); additions to `bmo-core.test.ts` (18 to 27), `bmo-redact.test.ts` (10 to 11), `tests/browser/bmo.spec.ts` (18 to 26). They were written by agents that did not write the code they test.
- The test agent found one bug the code had (fixed): dp's own lines put an id before a colon (`- <relationship id>: …`, `- <what>: <reason>`), so an id holding a secret-looking word (`session-cache`) was read as a secret key and its line masked. The id is now followed by a space and the manifest reason by a dash; a test keeps it so. The masking of `- <id>: …` lines was already in 0.6.1 for relationship lines.
- `/code-review` (high): nine findings, all fixed, each with a test that fails before the fix: line numbers after a masked multi-line block; a file ref copied from the excerpt title; a gap in the earlier turns sent; cited lines kept after the editor closed; dp's own model folders walked as docs when the code root is above the project; import handoffs without their template; long relationship notes not citable; the text-answer limit not enforced; a layout test reading the old answer.
- `/security-review`: no finding that meets the bar. It checked the `docs` selector and the doc walk against the file gate (hidden paths, deny-list, must-not-open, ignore list, links, the code root), the redaction change rule by rule against `main` (fails closed), what the pack, preview, run log and CLI expose, chip targets (server-resolved, never a URL, no HTML), system text, and routes.
- By hand: the real-run gate below, and the gate's answer shown in the UI (Chromium) with its chips clicked.

## The real-run gate

Route: the handoff, with the owner's own coding agent (this Claude Code session) writing `result.json` from `prompt.md` only, through `scripts/bmo-handoff-gate.ts` on a scratch copy of the demo. `dp bmo status` before the run: BMO on, backend handoff, no LLM connected ("This needs an LLM: connect one").

1. `explain` of `payment-orchestrator`, `explain-object@1`: "BMO · handoff · 9 of 11 statements cited · not checked by a person", 1 general, 1 held back: a cite added on purpose to `sample_code/payments/fraud-client.ts`, which was not sent, refused as bad cite, "not in the material sent". The same answer, checked by the real server against its own pack and shown in the UI: the same verdict; the chip `[sample_code/payments/orchestrator.ts:13-14]` opened the code editor with lines 13 and 14 selected, and `[model: payments-controller--payment-orchestrator]` opened that relationship.
2. After the review fixes (text templates version 2), `explain` of `payments-service`, `explain-object@2`: "10 of 12 statements cited", 1 general, 1 held back: a cite added on purpose to decision 0009, which does not exist, refused as "not in the material sent". Decision cites (0002, 0004, 0005), a note cite, numbers from the pack (120,000; 880; 2027) and a count claim ("five components", cited to each component) were checked and held.

The run records name the template, prompt version 2.0.0, sampling null (the handoff sends nothing) and the citation counts. The decision chip was clicked in the browser tests (`tests/browser/bmo.spec.ts`), not in the gate.

## Differences from the wave file

- **Sampling (Q1.4).** The answer was temperature 0 everywhere and a seed where the API has one. The Claude API refuses `temperature`, `top_p` and `top_k` with a 400 on every model at the API version dp sends (2026-10-21; checked in the Claude API reference on 2026-12-18) and has no seed, so dp sends neither and the run log records null. For OpenAI's default model (`gpt-6-astra`, a reasoning model) support could not be confirmed, so it gets neither; `gpt-4o` and `gpt-4.1` get both [Training]. Ollama gets both. This follows the rule "leave out what a model rejects".
- **The gate's route.** Handoff for text tasks in the app is Wave 25, so the gate ran through an unshipped script, not a route a person uses in the app (owner's choice this session). The chips were then checked in the UI with the same answer.
- **Items dropped whole.** Code excerpts are still cut at the per-file byte limit; such an item is "the first N lines", and the manifest says after which line.
- **Author and role per block (COD-11).** Decision items carry their deciders and date. Model fields have no author of their own and comments come with Wave 2, so the rest stays planned (COD-11 says so).
- **Task inputs.** The packs are built inside each task's `build` from item lists, not passed in as a finished pack, so the import tasks and their callers stayed unchanged.
- **Prompt too large.** Refused by `runTask` when it runs, not by the pack builder.
- **Answer lengths.** The text tasks' output limits went up (explain, draft summary and challenge 3,000 tokens, ask 4,000), because cited JSON is longer than plain text.
- **The matcher is approximate**, not computed: it misses paraphrases and leans towards holding back (a short element name such as "API" matches every "API"). `docs/determinism.md` says so.
- **Draft summary** is a statement list like the other answers (owner's choice this session).

No "Stop and ask" condition fired: the gate answers came back in the contract's shape.

## Limits and not verified

- No direct provider has answered through dp yet: the Claude API, the OpenAI API and Ollama (direct) are tested against fakes only. The answer shape is checked against all three by schema round trips (`tests/unit/bmo-providers.test.ts`), not by a real call. U1 and U3 in `docs/manual-test-plan.md` stay open for them.
- The OpenAI default model's acceptance of `temperature` and `seed` is not known; it gets neither.
- The check does not ask whether a cite supports everything its statement says, only that it points at what was sent (and holds the quote). Wave 30 measures answers.
- Docs walk: at most 200 entries and a few sections; in a large repository a relevant doc can be missed.
- Known and not new: in `maskXml` a value equal to its tag name (`<password>password</password>`) can be matched at the tag instead of the value.
- The visibility rule is an input only; what it hides is Wave 19's.
- Manual test plan rows MT-DRAFT-299 to 308 are added; MT-DRAFT-301 and 305 need a direct provider.

## Notes for the release entry

- Added: BMO's text answers (explain, ask, challenge, draft summary) are lists of statements with citations that dp checks against what it sent: objects of the model, code lines, decisions, notes, docs and scan facts. A statement that names something without a valid citation is held back under "N claims without a valid citation"; the answer is labelled "BMO · model · N of M statements cited · not checked by a person".
- Added: citation chips open the object, the code file at the cited lines, or the decision, inside dp only.
- Added: one fixed prompt template per situation, shown by name and version in the preview and the run log; every prompt starts with a manifest of what it holds and what was left out, and why.
- Added: BMO can read the repository's Markdown docs under the code folder, through the same file gate as code.
- Added: `docs/determinism.md`, what dp computes and what BMO proposes, per feature.
- Changed: temperature 0 and a seed are sent where the provider takes them (Ollama; older OpenAI models); the run log records what was sent.
- Changed: the prompt version is 2.0.0; an import file written for 1.0.0 gets a warning.
- Fixed: a model line whose id held a word such as "session" or "token" was masked as if it were a secret.
- Fixed: line numbers of a code excerpt stay right after a masked multi-line secret.

## Questions

None. The sampling difference follows the owner's rule for what a model rejects; no new question was added to `docs/open_questions.md`.

## Feedback

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### 0.6 What makes a better fixed context prompt?

You asked that the prompts stay hard-coded for specific situations and never be written by an LLM. That is already how dp works [Fact]:

- every system text is a fixed TypeScript builder (`src/assistant/prompts.ts:130-261`, `PROMPT_VERSION` 1.0.0 at `:23`);
- data goes only into fenced, redacted blocks (`prompts.ts:42-53`);
- a test checks that system text never contains repository data (`tests/unit/bmo-core.test.ts:89`).

What makes a fixed prompt give better answers [Proposal, common practice]:

1. **One template per situation:** explain an object, explain a diagram, compare two versions, review drift, check anti-patterns, answer a question about dp. Each has an id and a version, shown in the preview.
2. **A fixed order:** the task, the rules, the shape of the answer, then the data from most to least important.
3. **A budget for each block**, so a big code excerpt can't push the model out. Whole items are dropped, never cut in half.
4. **A list of what was included, what was left out and why** ("12 files left out: budget"). The model can then say "I wasn't shown that" instead of guessing, which means fewer false positives.
5. **Stable ids for everything that can be quoted:** object ids, file and line, decision numbers, note ids. The answer cites them, and dp checks the citations.
6. **An explicit "say you don't know" rule**, with open questions at the end.
7. **Short worked examples, written by hand and kept in code**, for the hardest tasks.
8. **An evaluation set:** fixed inputs with known right answers, so a prompt change is measured, not guessed.

Built in Wave 1 (items 1 to 7) and [Wave 30](wave-30-bmo-evaluation.md) (item 8). See Q1.1 to Q1.4.

### A6. How BMO's output is labelled

**Recommended**

- Labels appear in the UI and in review files only, for example: "BMO · model · 5 of 7 statements cited · not checked by a person".
- Nothing is stored as a label in the model (COD-02, COD-03).
- Once you accept something, it is yours.

**Owner's thinking:** Go with whatever you think is best.

**Applied.** As recommended: labels in the UI and review files only; nothing stored in the model (COD-02, COD-03).

### ★Q1.1 What must carry a citation, and what happens to a sentence without one?

**Analysis** [Fact]

- **Only import items carry evidence today** (`src/import/review.ts:174-300`).
- **Text answers are plain text.** The only checks are that the text is not empty and is under 100,000 characters (`validateText`, `src/assistant/tasks.ts:271-288`).
- **The material is already citable:**
  - object ids are written next to names (`src/assistant/modelText.ts:88`);
  - code excerpts carry their path and line numbers (`codeExcerpts.ts:209-211`, `:332-334`);
  - scan facts have ids.

**Options**

1. Every statement must cite, or it is dropped.
2. Every statement that names a file, an object or a number must cite. Other statements are shown, marked "not cited".
3. Citations are optional and shown when present.

**What dp checks, in every option**

- A cited object exists in the version shown.
- A cited file and its lines were really in what was sent, after redaction.
- The quoted text is found there.
- A citation link only moves around inside dp.

**Recommended.** Option 2. The answer comes back as a list of statements, so dp never needs an LLM to split sentences.

**Owner's thinking:** Every statement needs a citation when referring to things.

**Applied.** Read as option 2 with a wide meaning of "things", plus the strict half of option 1.

- **What counts as referring to a thing:** the statement names an object, a relationship, a file or path, a decision, a note, a doc section or a number that was in what was sent. dp finds this by matching the names, ids, paths and numbers of the pack in the statement's text, so no LLM is involved.
- **What happens:** such a statement must carry a cite that dp verifies. One without a valid cite is **not shown in the answer**. The answer ends with "N claims without a valid citation", which opens to list them, each marked "no citation" or "bad cite".
- **General statements** that refer to nothing in the pack (a definition, advice) are shown and marked "general".
- **Confirmed:** held back until the person asks. Showing them inline, marked, is the milder alternative and a one-line change.

### ★Q1.2 Where do the prompt templates live, and who can change them?

**Analysis**

- **In code.** `prompts.ts` grows into a registry of templates, one per situation.
  - Each is versioned and shown read-only in the preview, for example "explain-object v2".
  - It changes only through a code change, is never written by an LLM, and has no per-project override.
- **The alternative:** templates per project that people with `bmo.settings` or `edit` can edit.
  - It is flexible.
  - But runs could no longer be compared.
  - And it opens a path for repository text into system text, which the test at `bmo-core.test.ts:89` forbids.

**Recommended.** In code only.

**Owner's thinking:** In code.

**Applied.** As recommended: templates live in code only, never per project, never written by an LLM.

### ★Q1.3 Who builds the evaluation set, and who runs it with real models?

**Analysis**

- CI calls no model; tests use the fake backend. (An LLM may be used in development.)
- The fake backend gives canned answers (`src/assistant/fakeBackend.ts`).
- Proposed setup:
  - **Fixtures written by hand:** the demo and two small repositories, each with known right answers (the containers, the lines, which statements are true).
  - **CI checks the checkers:** the citation checker and the scorer, run on canned answers.
  - **Real runs by you only:** `dp bmo eval --yes-send`, with the results written into the wave's review file.

**Recommended.** As proposed. Your thinking could add which providers you will run; each real run costs money.

**Owner's thinking:** Delay this; testing and evaluation need much more thought. Later: needed before 1.0.0.

**Applied.** The evaluation set is [Wave 30](wave-30-bmo-evaluation.md), built right after this wave.

- **Not in Wave 1:** the fixtures with known right answers, the scorer, the runner.
- **Kept in Wave 1:** ordinary unit tests of dp's own code (context packs, the citation checker with canned answers from the fake backend, the providers' answer handling). They test our code, not how good a model is.
- **Knock-on:** [Wave 14](wave-14-retrieval-local-models.md) part B's word index is measured with Wave 30's cases.

### Q1.4 Temperature and seed

**Recommended.** Temperature 0 everywhere, and a seed where the API has one (OpenAI and Ollama do; the Anthropic API has none [Training]). Both go into the run log. dp never claims a run can be repeated exactly.

**Owner's thinking:** Yes, that works.

**Applied.** As recommended.

### Q1.5 Can BMO cite the repository's own docs?

**Recommended.** Yes. Markdown files under the code root (README, docs, ADRs kept in the repo) can be quoted and cited. They go through the same file gate as code: redaction, must-not-open, and COD-03. They enter a pack by rank under the budget or by a selector, not always.

**Owner's thinking:** Yes.

**Applied.** As recommended, with the rank rule above.

