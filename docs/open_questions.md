# Open questions

Questions about designPerspectives that are not settled yet. Nothing here is a decision. Settled decisions are in [decisions.md](decisions.md); planned work is in [planned_features.md](planned_features.md) and the wave plans.

**Rules**

- One list: every open question lives in this file. A wave file or a planned feature that depends on a question cites its id (for example "waits for OQ-SEC-13") and does not keep its own copy.
- A question that needs a person's decision is written here, with an id `OQ-<TOPIC>-<n>` (the topic codes of decisions.md). An id is never reused.
- Each question says what it affects (decisions, waves, code). A recommended answer is marked as a recommendation; facts carry a source (a file, a decision, a command).
- When a question is answered, the answer is written where it belongs (a new or changed entry in decisions.md, or the planned feature, wave plan or guide it concerns), and the question is removed from this file.

## Open questions

### OQ-PRO-2: how the benchmarks are run: reference models, repositories, matching, the LLM, publishing, failure lines

- **What is settled:** what the benchmarks measure (the owner's answer to OQ-PRO-1, 2026-12-22): performance, security, deployability, and how well dp serves professional architecture work across the software development life cycle. The four groups and their measures are in [Wave 35](waves/wave-35-benchmarks.md).
- **Affects:** [Wave 35](waves/wave-35-benchmarks.md), the README and the 1.0.0 release notes (where the numbers appear), [release-1.0.0-checklist.md](release-1.0.0-checklist.md) (the Benchmarks item). The life-cycle group waits for points 1 to 4, and the count of harmless values masked by mistake (S1) for point 2; the rest of performance, security and deployability needs no reference model, no repository and no LLM.
- **Question:** six points, each with a recommendation [Proposal]:
  1. **Who draws the reference models?** Recommended: the owner, from each project's own documents, before any scan of it is looked at; a second person checks a sample when one is available, and the report says whether one did.
  2. **Which repositories?** Recommended: three to start with, one small, one medium and one large, in at least two languages, each with documented architecture and an open licence, pinned to a commit and never copied into this repository.
  3. **What counts as a match?** Recommended: the same code path first, else the same name after normalisation; C2 and C3 only, because C1 comes mostly from what a person types.
  4. **Which LLM, and at what cost?** Recommended: the scan without an LLM is the main number. BMO's numbers are a second table, from one provider and model named with its date, under a money limit the owner sets before the run.
  5. **What is published?** Recommended: one table per group in the README and the release notes, each number with its N, method, machine and date.
  6. **What result leads to work?** Recommended: any planted secret that gets through, any changing route without a permission, or any clean install that fails stops the release. For accuracy and speed, the first run sets the line, and a later run that is clearly worse opens a work item.

### OQ-MOD-1: what is a "broken connection" when dp already refuses a missing end?

- **What is settled:** "broken connections" are a kind of finding (the owner's request), built in Wave 6 as option a below. The plan named three cases: a relationship without its target, a flow step on a deleted relationship, and an empty address (`dp.run.url`) where one is required.
- **What the code says:** the first two are errors of `dp check` already (`src/core/validate.ts`), and the next edit drops such a flow step (`syncFlow` in `src/core/flows.ts`). No rule requires an address: RUN-07 says that an element may have one.
- **Affects:** MOD-19, and `brokenConnections` in `src/core/findings.ts` ([Wave 6](waves/wave-06-review.md), built with option a).
- **Question:** what should dp report as a broken connection?
  - **a. What is really broken (recommended) [Proposal].** The two errors also show on the Findings page, and cannot be acknowledged. One new finding: a stage of a connector that names an element which is not in the model; dp treats it as no link. A missing address is no finding.
  - **b. Also a missing address:** each line that lists HTTP endpoints and leads to an element without an address. It helps a team that uses System Testing, and nags every other team.
- **Until it is answered,** option a holds. Option b would add one rule to the table of findings and change nothing that is built.

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02, `COMPONENT_SKIP_DIRS` in `src/import/scan.ts`, built in Wave 15a): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
| The export spec in Firefox (PRO-18, MOD-17): `DP_E2E_ALL_BROWSERS=1 npx playwright test -c config/playwright.config.ts tests/browser/export.spec.ts`, which includes Wave 4's Data access page and CSV download in an exported page. It ran in Chromium and WebKit; Playwright's Firefox does not start on this Mac. | A machine where Playwright's Firefox starts (Linux) | The Wave 4 review's "How it was checked" |
| Opening a file on this computer on Linux (SEC-03): with `dp serve` on a Linux desktop, open a referenced PDF, a spreadsheet and an image, then try a PDF with the execute bit and a path with `$` in it, and press **Open in your editor** on a `.ts` file. Steps: MT-DRAFT-371 and MT-DRAFT-381. | A Linux machine with a desktop | The rows' Result column in the manual test plan; a change to the rules edits SEC-03 |
| Whether other local servers report a model's context window or GPU share (LM Studio, llama-server, vLLM; COD-16): none was run for Wave 14a, and dp reads neither from an `openai-compatible` server. Run one, connect it, send one task and note any field that gives the window, and how a too-long prompt is answered. | A machine with one of these servers | The Wave 14 review file or, while it is open, the wave file; a change to what dp reads edits COD-16 |
