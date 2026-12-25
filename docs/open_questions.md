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

### OQ-MOD-2: does dp store who set a rating, and when?

- **What is settled:** ratings are set by people, and a BMO label is never stored in the model ([waves/README.md](waves/README.md), "Rules for every wave agent"). A rating today holds a name, the stars, "driving" and a note, with no person and no date (`Rating` in `src/shared/types.ts`).
- **Affects:** [Wave 9](waves/wave-09-characteristics-table.md) (the Source column, the age of ratings in vitality), [Wave 11](waves/wave-11-bmo-reviews.md) (what an accepted proposal shows); MOD-14.
- **Question:** which?
  - a. The server stores the name and the date when a rating or a needed value changes, as an acknowledgement does (MOD-19); older ratings read "not recorded". Cost: names are in the model file, its diffs and exports. BMO context packs send rating rows whole, so they must leave the name out.
  - b. Nothing is stored. The Source column and the age of ratings are dropped.
- **Recommendation** [Proposal]: a.

### OQ-MOD-3: is vitality separate figures or one number?

- **What is settled:** vitality is a computed health row with its formula shown, and it never sets stars (Wave 9, the owner's answers).
- **Affects:** [Wave 9](waves/wave-09-characteristics-table.md).
- **Question:** which?
  - a. Separate figures (share rated, ages, open findings, "needs a look" items), each with its formula.
  - b. One number made from them with weights.
- **Recommendation** [Proposal]: a. A weight would be a number dp chose and nobody measured.

### OQ-MOD-4: the rule about waiting lines between containers that scale differently

- **What is settled:** MOD-20 leaves the rule out because it needs the characteristics of Wave 9. A rule in no preset is on in every project (`ruleState` in `src/shared/rules.ts`), so "off by default" means a rule in a preset a project switches on.
- **Affects:** [Wave 9](waves/wave-09-characteristics-table.md), MOD-20, [planned_features.md](planned_features.md).
- **Question:** which?
  - a. Wave 9 builds it, off by default.
  - b. It becomes a planned feature.
- **Recommendation** [Proposal]: b.

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02, `COMPONENT_SKIP_DIRS` in `src/import/scan.ts`, built in Wave 15a): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
| The export spec in Firefox (PRO-18, MOD-17): `DP_E2E_ALL_BROWSERS=1 npx playwright test -c config/playwright.config.ts tests/browser/export.spec.ts`, which includes Wave 4's Data access page and CSV download in an exported page. It ran in Chromium and WebKit; Playwright's Firefox does not start on this Mac. | A machine where Playwright's Firefox starts (Linux) | The Wave 4 review's "How it was checked" |
| Opening a file on this computer on Linux (SEC-03): with `dp serve` on a Linux desktop, open a referenced PDF, a spreadsheet and an image, then try a PDF with the execute bit and a path with `$` in it, and press **Open in your editor** on a `.ts` file. Steps: MT-DRAFT-371 and MT-DRAFT-381. | A Linux machine with a desktop | The rows' Result column in the manual test plan; a change to the rules edits SEC-03 |
| Whether other local servers report a model's context window or GPU share (LM Studio, llama-server, vLLM; COD-16): none was run for Wave 14a, and dp reads neither from an `openai-compatible` server. Run one, connect it, send one task and note any field that gives the window, and how a too-long prompt is answered. | A machine with one of these servers | The Wave 14 review file or, while it is open, the wave file; a change to what dp reads edits COD-16 |
