# Open questions

Questions about designPerspectives that are not settled yet. Nothing here is a decision. Settled decisions are in [decisions.md](decisions.md); planned work is in [planned_features.md](planned_features.md) and the wave plans.

**Rules**

- One list: every open question lives in this file. A wave file or a planned feature that depends on a question cites its id (for example "waits for OQ-SEC-13") and does not keep its own copy.
- A question that needs a person's decision is written here, with an id `OQ-<TOPIC>-<n>` (the topic codes of decisions.md). An id is never reused.
- Each question says what it affects (decisions, waves, code). A recommended answer is marked as a recommendation; facts carry a source (a file, a decision, a command).
- When a question is answered, the answer is written where it belongs (a new or changed entry in decisions.md, or the planned feature, wave plan or guide it concerns), and the question is removed from this file.

## Open questions

None at the moment.

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
| The export spec in Firefox (PRO-18, MOD-17): `DP_E2E_ALL_BROWSERS=1 npx playwright test -c config/playwright.config.ts tests/browser/export.spec.ts`, which includes Wave 4's Data access page and CSV download in an exported page. It ran in Chromium and WebKit; Playwright's Firefox does not start on this Mac. | A machine where Playwright's Firefox starts (Linux) | The Wave 4 review's "How it was checked" |
| Opening a file on this computer on Linux (SEC-03): with `dp serve` on a Linux desktop, open a referenced PDF, a spreadsheet and an image, then try a PDF with the execute bit and a path with `$` in it, and press **Open in your editor** on a `.ts` file. Steps: MT-DRAFT-371 and MT-DRAFT-381. | A Linux machine with a desktop | The rows' Result column in the manual test plan; a change to the rules edits SEC-03 |
