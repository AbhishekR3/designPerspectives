# Open questions

Questions about designPerspectives that are not settled yet. Nothing here is a decision. Settled decisions are in [decisions.md](decisions.md); planned work is in [planned_features.md](planned_features.md) and the wave plans.

**Rules**

- One list: every open question lives in this file. A wave file or a planned feature that depends on a question cites its id (for example "waits for OQ-SEC-13") and does not keep its own copy.
- A question that needs a person's decision is written here, with an id `OQ-<TOPIC>-<n>` (the topic codes of decisions.md). An id is never reused.
- Each question says what it affects (decisions, waves, code). A recommended answer is marked as a recommendation; facts carry a source (a file, a decision, a command).
- When a question is answered, the answer is written where it belongs (a new or changed entry in decisions.md, or the planned feature, wave plan or guide it concerns), and the question is removed from this file.

## Open questions

### OQ-COD-2: should the secret rules leave data names alone?

- **What was found (fact):** the secret rules of COD-03 (`secretIn` and `redactText` in `src/assistant/redact.ts`) read a data item named like a secret field as a secret. `dp export html` refuses a model with a table named `credentials` (`findSecrets` in `src/export/exportReport.ts`). The masking turns `[{"name": "credentials", "kind": "table"}]` into `[{"name": "credentials", "•••": "table"}]`, and `credentials: CU` into `credentials: •••`. The same name in words (`creates and updates "credentials"`) is not flagged. A line's condition can trigger it too: a flag such as `token-refresh-v2 = on` is masked as `token-refresh-v2 = •••`. The export can be told to keep a flagged field with `--allow-secret-looking <field>`. Found in Wave 4, where the demo's table was renamed `logins` because of it; the rules are older than Wave 4.
- **Affects:** COD-03 (what is masked), PRO-18 (the export's secret check), BMO packs that hold data lists, the data names of HUB-06 and MOD-17.
- **Options:**
  1. Keep the rules: a person renames the data item or the flag, or exports with `--allow-secret-looking`.
  2. The secret check and the masking skip the `name` values of `dp.data` and the `asset` values of `dp.data.access`: they are names a person gave, like element names.
  3. Read a secret field's name followed by `,` or `}` in JSON as a name in a list, not as a key with a value. **Recommended** [Proposal]: it fixes the misread JSON for every field, not only data; text like `credentials: CU` is still flagged, because it reads as a key with a value.

### OQ-COD-3: should a folder that holds only one other folder count toward the scan's depth limit?

- **What was found (fact):** the scan proposes component folders at most `componentDepth` folders under a container's source root (default 2, at most 10; `src/import/intake.ts`). Java, Kotlin, Scala and C# projects keep their code under long package paths: `src/main/java/com/acme/shop/orders/` is seven folders deep. Such a project gives no component candidate until the setting is raised. Since Wave 5b the scan says how many folders it left out and which setting to raise (limit `component-depth`, `src/import/scan.ts`).
- **Affects:** COD-02 (the scan's component rule), [Wave 15](waves/wave-15-guided-import-interview.md) (its component cards come from these candidates).
- **Options:**
  1. Keep the rule: a person raises the setting when the scan says so.
  2. A folder that holds only one other folder and no source file does not count. **Recommended** [Proposal]: long package paths then give components without a setting. The cost: the candidates of a project scanned before can change, so the scan would have to say so.

### OQ-PRO-1: the purpose, measures, ground truth and repos of the benchmarks

- **Affects:** [Wave 35](waves/wave-35-benchmarks.md) (all of it), the README and the 1.0.0 release notes (where the numbers appear), [release-1.0.0-checklist.md](release-1.0.0-checklist.md) (the Benchmarks item).
- **Question:** what the benchmark numbers are for; which measures to keep from the wave's "Benchmarks to consider" list (B1 to B7); how the hand-drawn reference models are made and checked; which open source repos; the matching rule; which LLM and cost limit; what is published and how it is worded; what result would count as a failure that leads to work. The wave file lists the eight topics.
- **Recommendation:** answer it in a discussion with the owner at the start of Wave 35, before any code, as the wave file requires. Until then the wave's goal and results table are a first sketch and nothing is built from them.

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
| The export spec in Firefox (PRO-18, MOD-17): `DP_E2E_ALL_BROWSERS=1 npx playwright test -c config/playwright.config.ts tests/browser/export.spec.ts`, which includes Wave 4's Data access page and CSV download in an exported page. It ran in Chromium and WebKit; Playwright's Firefox does not start on this Mac. | A machine where Playwright's Firefox starts (Linux) | The Wave 4 review's "How it was checked" |
| Opening a file on this computer on Linux (SEC-03): with `dp serve` on a Linux desktop, open a referenced PDF, a spreadsheet and an image, then try a PDF with the execute bit and a path with `$` in it, and press **Open in your editor** on a `.ts` file. Steps: MT-DRAFT-371 and MT-DRAFT-381. | A Linux machine with a desktop | The rows' Result column in the manual test plan; a change to the rules edits SEC-03 |
