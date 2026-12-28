# Open questions

Questions about designPerspectives that are not settled yet. Nothing here is a decision. Settled decisions are in [decisions.md](decisions.md); planned work is in [planned_features.md](planned_features.md) and the wave plans.

**Rules**

- One list: every open question lives in this file. A wave file or a planned feature that depends on a question cites its id (for example "waits for OQ-SEC-13") and does not keep its own copy.
- A question that needs a person's decision is written here, with an id `OQ-<TOPIC>-<n>` (the topic codes of decisions.md). An id is never reused.
- Each question says what it affects (decisions, waves, code). A recommended answer is marked as a recommendation; facts carry a source (a file, a decision, a command).
- When a question is answered, the answer is written where it belongs (a new or changed entry in decisions.md, or the planned feature, wave plan or guide it concerns), and the question is removed from this file.

## Open questions

### OQ-COD-5: how BMO gets to more right answers before 1.0.0, and how many are enough

- **What is settled:** BMO has to give more right answers than in the comparison of December 27 and 28, 2026, before 1.0.0 is released (the owner's requirement, 2026-12-27). The default model for the Claude API is Claude Sonnet 5.6 (COD-10). The owner wants to think the rest through; nothing below is decided.
- **Where it stands** (the default model, form of the answer enforced; the full table is in the [user guide](user-guide.md#choosing-a-model)):
  - 74 of 153 answers were fully right: 51 cases, three times each. 25 of the 51 cases were right at least twice in three tries, 23 never.
  - 27 of 36 verdicts in BMO's reviews were right. 6 of the 9 wrong ones are the same two rows, wrong each time.
  - 51 of the 79 answers that were not fully right missed exactly one expected thing and had nothing else wrong. For 28 of the 79 the only fault was that it did not name an expected gap in the material. dp looks for fixed words there, so some of them may have named it in other words.
  - A larger model does not close the distance: Claude Opus 5.6 also got 74 of 153, and 28 of 36 verdicts. 13 of the 51 cases were never fully right with any of the three models, so some of the distance may lie in the cases and the prompts.
- **Affects:** COD-10, COD-18, the cases in `demo/bmo-eval/`, the prompts (`src/assistant/prompts.ts`), planned features A45 and A46, [Wave 35](waves/wave-35-benchmarks.md), [release-1.0.0-checklist.md](release-1.0.0-checklist.md) (section 4, BMO).
- **Question:** eight points, each with a recommendation [Proposal]:
  1. **Which figure has to get better?** "Fully right" is strict: every expected source cited, every expected gap named, nothing made up. An answer can miss it for one word and still help. Recommended: two figures that count, right verdicts and cases that are right at least twice in three tries, and one that must not get worse, what dp holds back or cannot verify (46 of 967 statements, parts and lines today).
  2. **What has to be reached?** Recommended: set the number after point 3, because a wrong case makes any number wrong. As a first aim for the default model: 40 of 51 cases (25 today) and 33 of 36 verdicts (27 today).
  3. **Are the cases themselves right?** Recommended: first of all, a person reads the 13 cases that no model got right, and says for each whether the case, the prompt or the model is at fault. A case changes only with a written reason, and the figures are given for the old and the new cases, so that easier cases are never taken for better answers.
  4. **What may change, and in which order?** Recommended: the wording of the prompts first (naming what the material does not say is the most common miss), then what is sent (A45: code for the label suggestions; A46: a line that a diagram only summarises), then how hard the model thinks (dp sends no effort today, so the model's own default counts). One change at a time, measured each time.
  5. **May dp use a stronger model for some tasks?** Opus was a little better in the reviews and costs about 60% more. Recommended: not before 1.0.0, unless the aim for verdicts cannot be met with the default model; a person can already name another model.
  6. **On what is it measured?** Most tasks have two cases, all about the demo, so one more or one fewer proves nothing. The verdicts are not scored by `dp bmo eval`: they were counted with a key written for the comparison. Recommended: at least five cases for each task, some of them kept unread while the prompts are changed, and the key for the verdicts moved into the cases. Real repositories come with Wave 35 (OQ-PRO-2, points 2 and 4).
  7. **Through which way, and at what cost?** The comparison went through a coding agent's command line, never through the API. One pass over all cases, three times each, is about $7 at the list price of the default model. Recommended: the owner's subscription while working on it, and one pass through the API before the release, which the checklist asks for anyway.
  8. **When?** Recommended: a wave of its own before Wave 35, because Wave 35 publishes BMO's figures.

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

### OQ-MOD-6: does a box that only does steps of a pipeline count as connected?

- **What is settled:** a box with no lines is a warning, on by default, in "C4 basics" (the owner, 2026-12-27; [Wave 37](waves/wave-37-diagram-clarity.md)).
- **Affects:** MOD-16, MOD-20, [Wave 37](waves/wave-37-diagram-clarity.md) (`c4/unconnected`), the demo.
- **Fact:** as the wave is written, the rule warns about 15 boxes of the demo: Statement Job with its 10 components, and Pipeline Worker with its 3. No line touches them, but each does a step (a stage) of a line that is a pipeline (`dp.stages`). Counted from `demo/workspace.json` on 2026-12-27; with steps counted, the demo has none.
- **Question:** does doing a step count as being connected? Recommended: yes, for the box that a pipeline names as a step and for what holds it. The other choice: every box needs a line of its own, and the demo gets 15 warnings or new lines.

### OQ-MOD-7: does the warning for a box with no lines speak in a model that has no line at all, and in a hub's catalog?

- **Affects:** MOD-20, HUB-06, [Wave 37](waves/wave-37-diagram-clarity.md).
- **Fact:** a catalog holds shared parts and has no lines by nature. All 6 parts of the demo hub's catalog would be warned about, and so would the first box of every new project.
- **Question:** three choices. Recommended: neither; dp says once, as "Not checked", that the model has no line yet. Or only the catalog is spared. Or the warning speaks everywhere.

### OQ-CAN-2: which marks of the app stay out of a downloaded picture?

- **Affects:** [Wave 37](waves/wave-37-diagram-clarity.md), `exportImage` in `ui/src/canvas/Canvas.tsx`.
- **Fact:** a picture today also holds the number of open comments, "3 inside" and "open", the frame and handles of a selected box, and the marks of System Testing. Placed notes and sticky notes are left out already.
- **Question:** three choices. Recommended: leave those four out, because they are controls of the app or talk inside the team; marks about the design stay and the key explains them (conditions, contract changed, sensitive data, cost, driving, notes). Or the picture stays as on screen. Or only boxes and lines, with no mark at all.

### OQ-CAN-3: does the title on a downloaded picture carry a date?

- **Affects:** [Wave 37](waves/wave-37-diagram-clarity.md), [determinism.md](determinism.md).
- **Fact:** dp's outputs are the same for the same input; a static export takes its date from the person or the commit, never from the clock (PRO-18). A picture on a wiki page gets old without saying so.
- **Question:** two choices. Recommended: the day of the download, in small type; the switch "Title and key" takes it away too. Or no date, so that the same diagram always gives the same file.

### OQ-REC-1: the name and the items of the third starter list

- **Affects:** REC-05, [Wave 37](waves/wave-37-diagram-clarity.md). The ID of the list and the keys of its items are stored in people's files and cannot change after the release; the words can.
- **Fact:** the wave calls the list "Diagram review". The app already has "Design review" (Wave 31), which is something else.
- **Question:** two points, each with a recommendation [Proposal]:
  1. **The name.** Recommended: "Clear diagrams". Other choices: "Diagram review", or "Can others read it?".
  2. **The items.** Recommended: these six. Shorter: without the first and the last.
     - Look at each diagram as a newcomer: is it clear what kind of diagram it is, and of what?
     - Does each description say what the thing does, in words of the business, and not "business logic"?
     - Is every abbreviation explained, or known to everyone who will read it?
     - Does each label fit the direction of its arrow?
     - Where a colour, a border or a size was set by hand: is its meaning written down, or should it be a tag?
     - Can the diagrams be read in order, from the context down to the components?

### OQ-PRO-4: what is repaired before 0.13.0 is tagged?

- **Affects:** the release 0.13.0, the run log of the [manual test plan](manual-test-plan.md).
- **Fact:** the walk before 0.12.0 found about 80 faults, and its log leaves six older small ones for later.
- **Question:** three choices. Recommended: as for 0.12.0, everything that is wrong in what 0.13.0 adds, and anything that loses data or leaks; older small faults are named in the log. Or the six older ones too. Or only what blocks: data loss, leaks and broken features.

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02, `COMPONENT_SKIP_DIRS` in `src/import/scan.ts`, built in Wave 15a): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
| The export spec in Firefox (PRO-18, MOD-17): `DP_E2E_ALL_BROWSERS=1 npx playwright test -c config/playwright.config.ts tests/browser/export.spec.ts`, which includes Wave 4's Data access page and CSV download in an exported page. It ran in Chromium and WebKit; Playwright's Firefox does not start on this Mac. | A machine where Playwright's Firefox starts (Linux) | The Wave 4 review's "How it was checked" |
| Opening a file on this computer on Linux (SEC-03): with `dp serve` on a Linux desktop, open a referenced PDF, a spreadsheet and an image, then try a PDF with the execute bit and a path with `$` in it, and press **Open in your editor** on a `.ts` file. Steps: MT-DRAFT-371 and MT-DRAFT-381. | A Linux machine with a desktop | The rows' Result column in the manual test plan; a change to the rules edits SEC-03 |
| Whether other local servers report a model's context window or GPU share (LM Studio, llama-server, vLLM; COD-16): none was run for Wave 14a, and dp reads neither from an `openai-compatible` server. Run one, connect it, send one task and note any field that gives the window, and how a too-long prompt is answered. | A machine with one of these servers | The [Wave 14 review file](waves/wave-14-review.md); a change to what dp reads edits COD-16 |
