# Open questions

Questions about designPerspectives that are not settled yet. Nothing here is a decision. Settled decisions are in [decisions.md](decisions.md); planned work is in [planned_features.md](planned_features.md) and the wave plans.

**Rules**

- One list: every open question lives in this file. A wave file or a planned feature that depends on a question cites its id (for example "waits for OQ-SEC-13") and does not keep its own copy.
- A question that needs a person's decision is written here, with an id `OQ-<TOPIC>-<n>` (the topic codes of decisions.md). An id is never reused.
- Each question says what it affects (decisions, waves, code). A recommended answer is marked as a recommendation; facts carry a source (a file, a decision, a command).
- When a question is answered, the answer is written where it belongs (a new or changed entry in decisions.md, or the planned feature, wave plan or guide it concerns), and the question is removed from this file.

## Open questions

- **OQ-STK-1. Is `dp.element` part of the stable surface?** It is the OpenTelemetry span attribute that System Testing reads from trace files (`src/core/traces.ts`), not a model property, so the public surface snapshot does not list it (it is not in `DP_PROPERTY_KEYS`). It affects the stable-surface decision in Wave 28b and the trace reader's documented format. Recommendation (not decided): keep it out of the stable surface for 1.0.0 and read trace files as they are. Raised by [Wave 28a](waves/wave-28-quality-for-1-0.md) ("Part 28a as built", Questions).
- **OQ-STK-2. Should the npm package keep the `.js.map` sourcemaps?** The local build of `dist/` has 104 of them. They let a stack trace point to the TypeScript source; they also make the package larger. The package check (`scripts/check-package.ts`) allows them today. It affects the package contents check and the "package contents" item of the 1.0.0 checklist. No recommendation yet. Raised by [Wave 28a](waves/wave-28-quality-for-1-0.md) ("Part 28a as built", Questions).

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
