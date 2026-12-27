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

### OQ-PRO-3: the MCP server: what it offers, how it is guarded, and whether dp is also a client

- **What is settled:** PRO-12: dp is an MCP server in 1.0.0; the agent reads and proposes changes only into drafts; one project or a hub, on the same computer.
- **Affects:** PRO-12, [Wave 36](waves/wave-36-mcp.md), SEC-04, COD-08, COD-10, the security model in [CONTRIBUTING.md](CONTRIBUTING.md#security-model).
- **Question:** six points, each with a recommendation [Proposal]:
  1. **Is dp also an MCP client**, so that BMO can call other servers? Recommended: not in 1.0.0. It would add connected services beyond LLM providers and git hosting, and text from outside would reach BMO's prompts.
  2. **What does the server offer?** Recommended: reading first (search, context packs, diagrams, decisions, findings, checklist, metrics), and one way to propose: an import file that dp checks and makes into a draft.
  3. **What guards what leaves?** A BMO run shows the exact prompt before it is sent (COD-08); an agent over MCP reads without that step. Recommended: off until a person turns it on for the project on this computer.
  4. **Does "Use an LLM" off also turn MCP off?** Recommended: yes, because what the server reads out goes to an LLM.
  5. **Roles.** A local agent does not sign in. Recommended: as `dp context`, `--as ROLE` is required once a role has a "Cannot see" list, and the hidden parts stay hidden in reading and in drafts.
  6. **A protocol library or our own code?** Recommended: decide after reading the current protocol specification. A library is less upkeep and adds a runtime dependency to the three the server has.

### OQ-MOD-5: does a type that only allows more count as a breaking change of a contract?

- **What is settled:** MOD-21: for a contract, every change of a type counts as breaking. The owner's answer to Q13.5 names "a type change" without exceptions (the [review of Wave 13](waves/wave-13-review.md)).
- **Affects:** MOD-21, `src/core/contractFields.ts`, the findings `contract/breaking` and `dp contracts --fail-on breaking`. No stored data changes with either answer.
- **Question:** some changes of a type break nobody. A field of a request that was text and may be `null` now still takes what everybody sends, and a field of an answer that could be `null` and never is now is still understood. Should dp call these "changed, impact unknown" instead of "breaking"?
- **Recommended** [Proposal]: yes, by direction: for what is sent, breaking only when a type that was taken is not taken any more; for what is received, only when a type can come that could not before; a whole number counts as a number. Trade-off: fewer false alarms in CI, for a rule that is harder to explain than "the type changed".

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02, `COMPONENT_SKIP_DIRS` in `src/import/scan.ts`, built in Wave 15a): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
| The export spec in Firefox (PRO-18, MOD-17): `DP_E2E_ALL_BROWSERS=1 npx playwright test -c config/playwright.config.ts tests/browser/export.spec.ts`, which includes Wave 4's Data access page and CSV download in an exported page. It ran in Chromium and WebKit; Playwright's Firefox does not start on this Mac. | A machine where Playwright's Firefox starts (Linux) | The Wave 4 review's "How it was checked" |
| Opening a file on this computer on Linux (SEC-03): with `dp serve` on a Linux desktop, open a referenced PDF, a spreadsheet and an image, then try a PDF with the execute bit and a path with `$` in it, and press **Open in your editor** on a `.ts` file. Steps: MT-DRAFT-371 and MT-DRAFT-381. | A Linux machine with a desktop | The rows' Result column in the manual test plan; a change to the rules edits SEC-03 |
| Whether other local servers report a model's context window or GPU share (LM Studio, llama-server, vLLM; COD-16): none was run for Wave 14a, and dp reads neither from an `openai-compatible` server. Run one, connect it, send one task and note any field that gives the window, and how a too-long prompt is answered. | A machine with one of these servers | The [Wave 14 review file](waves/wave-14-review.md); a change to what dp reads edits COD-16 |
