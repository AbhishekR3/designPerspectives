# Open questions

Questions about designPerspectives that are not settled yet. Nothing here is a decision. Settled decisions are in [decisions.md](decisions.md); planned work is in [planned_features.md](planned_features.md) and the wave plans.

**Rules**

- One list: every open question lives in this file. A wave file or a planned feature that depends on a question cites its id (for example "waits for OQ-SEC-13") and does not keep its own copy.
- A question that needs a person's decision is written here, with an id `OQ-<TOPIC>-<n>` (the topic codes of decisions.md). An id is never reused.
- Each question says what it affects (decisions, waves, code). A recommended answer is marked as a recommendation; facts carry a source (a file, a decision, a command).
- When a question is answered, the answer is written where it belongs (a new or changed entry in decisions.md, or the planned feature, wave plan or guide it concerns), and the question is removed from this file.

## Open questions

### OQ-COD-1: may BMO's suggested labels replace the labels a relationship already has?

- **What was found (fact):** the `suggest-labels` task proposes better descriptions for relationships, but its import draft changes nothing. The importer keeps a field the model already fills unless an earlier import wrote it (`src/import/importer.ts`, the `not-empty` reason: "Kept the model's value: no earlier import of this field is recorded, so only empty fields are filled."). A relationship labelled "Uses" is not empty, so the suggested label is dropped. Found by the Wave 30 evaluation (`dp bmo eval`, cases `suggest-labels/*`, [wave-30-review.md](waves/wave-30-review.md)), and confirmed with the real importer.
- **Affects:** COD-02 (what an import may overwrite), the `suggest-labels` task (`src/assistant/tasks.ts`), `src/import/importer.ts`, `makeImportDraft` in `src/assistant/runTask.ts`.
- **Options:**
  1. For `suggest-labels` only, the draft replaces a description that is one of the generic labels the task looks for ("Uses" and the like); any other description a person wrote is kept. **Recommended:** the task does what it says, and a person's own words are never overwritten; the draft is still reviewed item by item before it is applied.
  2. For `suggest-labels`, the draft replaces every description it proposes; the review is the only guard.
  3. Keep the rule; the task's draft only lists the suggestions as review notes for a person to copy by hand.

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
