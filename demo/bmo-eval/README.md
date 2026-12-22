# BMO evaluation cases

This folder holds the fixed cases that `dp bmo eval` runs. Each case is one question to BMO on the demo model and its sample code, plus what a good answer must show. dp scores only what it can check itself: cites, expected facts, expected unknowns, forbidden refs and whether the reply was complete. There is no quality grade.

Nothing here is copied into your own project, and `npm run make-demo` leaves this folder alone.

## What is in it

```
cases/<task>/<id>.json            one case: the selectors of the run and what to expect
help-corpus.json                  the frozen help sections the help cases search (see below)
answers/<task>/<id>/<kind>.txt    canned answers, exactly as a backend returns them
```

Every one of the eleven tasks has at least two cases (`explain`, `ask` and `help` have three): `import-level`, `describe-to-model`, `explain`, `decision-from-draft`, `draft-summary`, `challenge`, `suggest-labels`, `ask`, `help`, `propose-key-code` and `resolve-imports`. The case `explain/payments-service` is the real-run gate of Wave 1.

The `propose-key-code` cases are `payments-controller` (one name is pinned already; `orchestrator.ts` is real but not sent) and `currency-converter` (two names are pinned already). A good answer proposes only what is not pinned. `bmo-propose-key-code.test.ts` checks that each good answer gives verified rows that can be pinned, and that the forged row of each `forged-cite` answer is not verified.

The `resolve-imports` cases are `two-copies` (one import that two folders hold; the importing code fits one) and `left-unknown` (two imports: one can be told, the other's copies are the same and a good answer leaves it in `unknowns`). The sample code has no import that matches several files, so both bring their own `files`.

## A case file

These fields (all required but `files`; anything else is refused; `id` must match the file name and `task` the folder):

| Field       | Meaning                                                                                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | Lower-case letters, digits and dashes.                                                                                                                                       |
| `task`      | One of the eleven task names.                                                                                                                                                 |
| `about`     | What the case checks, in plain words.                                                                                                                                        |
| `selectors` | What `dp bmo run` takes, without the task: `element`, `relationship`, `diagram`, `lens`, `refs`, `text`, `level`, `container`. `help` takes only `text` (the question).                       |
| `draft`     | A demo draft the run reads (`tell-customers-when-a-payment-is-held`), or `null` for the main model.                                                                          |
| `expect`    | `facts` (refs a good answer cites or proposes), `unknowns` (things the material leaves out, each `{id, terms}`), `forbidden` (refs a good answer must not touch).             |
| `canned`    | Which canned answers exist. It must include `good`.                                                                                                                          |
| `files`     | Optional: an object of path to text, laid over the fixture's sample code for this case only; nothing is written to disk. At most 20 files of at most 20,000 characters, each a clean relative path under `sample_code/` with no dot name. Part of the combined hash. |

An expected unknown counts as listed when any of its `terms` appears, as a whole term with letter case ignored, in one of the answer's unknowns (an import file's `questions`). This is approximate by design. `decision-from-draft` has no unknowns (its answer has no place for them).

### Refs

A ref is `model:ID`, `note:ID`, `file:PATH`, `doc:SECTION` (a help section ID such as `README.md#install`, the `help` task only), `fact:ID`, `sticky:ID` (a sticky note), `comment:ID` (a comment thread; text answers only) or `attachment:NAME` (an attached file, by its name as the attached-files block lists it or by its sha256; text answers only). How each is checked depends on the output:

| Output                                                | A fact counts when                                                                                                                      | A forbidden ref is hit when                                           |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Text (explain, ask, challenge, draft-summary, help)   | an accepted cite points to it (a `note` cite counts for `note:ID` and `model:ID`)                                                       | any cite names it, valid or not                                       |
| Import file (import-level, describe-to-model, suggest-labels) | `model:` is an object ID or relationship key in the file; `file:` and `fact:` are evidence that passed dp's own checks                  | the file proposes that ID or cites that path or scan fact             |
| Decision (decision-from-draft)                        | `model:` is an ID in `affects`                                                                                                          | an `affects` entry has that ID                                        |

The `help` task sends the six best-matching sections of dp's own help (README, planned-change, the security model, the changelog, the decisions, the CLI help and the help card's hints) with the question; its cases cite sections with `doc:` kind cites, and cases name README and planned-change sections because those change least. The evaluation does not read the live docs: its help cases are built from the frozen copy `help-corpus.json` (the whole corpus at the time it was written, stable JSON), so an edit to the README or the decisions cannot make a canned answer stale. `dp bmo run help` still searches the live docs. To refresh the copy on purpose (for example after a rewrite of a cited section), run `npx tsx scripts/make-help-corpus.ts`, then `dp bmo eval --canned`, and fix the answers under `answers/help/` that no longer score as their kind says. When a case is built, dp checks that expected `model:` and `decision:` refs exist, expected `file:` paths are real files, and forbidden refs are traps that are really absent: not in the material sent (text), not in the model or code folder (import), not among the draft's changed IDs (decision). An import file may propose new objects, so an expected `model:` ref of an import case may be a new ID (the describe-to-model cases expect only what the description adds; restating an existing object is not part of the task).

## Canned answers

A canned answer is a plain text file, one per kind. Each bad kind changes exactly one thing from `good`, so only its own dimension fails:

| Kind              | Change from `good`                                                       | What the scorer must show                     |
| ----------------- | ------------------------------------------------------------------------ | --------------------------------------------- |
| `good`            | none                                                                     | full score                                    |
| `forged-cite`     | one more item that cites something not sent or not real                  | a forged cite or a forbidden ref              |
| `missing-fact`    | one expected fact left out                                               | a missed fact                                 |
| `missing-unknown` | the unknowns (or questions) emptied                                      | a missed unknown                              |
| `truncated`       | `good` cut in the middle of a string                                     | a reply that is not JSON                      |
| `cut-off`         | no file: the canned backend reports a cut-off answer                     | a cut-off reply                               |

`decision-from-draft` has no `missing-unknown`.

## Run it

```bash
dp bmo eval --canned                       # score every canned answer; no settings, no network; exit 1 if a kind is not found
dp bmo eval --canned --case explain/payments-service
dp bmo eval --preview [PATH]               # write every prompt to PATH/.dp/bmo/eval/preview/; sends nothing; prints a combined hash
dp bmo eval --yes-send HASH [PATH]         # send each prompt to the configured backend, or read each case's result.json (handoff)
```

`--task TASK` and `--case TASK/ID` narrow a run. The preview and the send must use the same filters, because the hash covers the cases. A filtered preview keeps the folders (and `result.json` files) of cases outside the filter. Reports go to `.dp/bmo/eval/`, outside git. A low score never changes the exit code.

A send stops at once when BMO is off (no usable credential), and after two backend failures in a row; one slow case, such as a timeout, does not end the run. A run that stopped, or has a case that errored or was not run, exits 1. An answer that cannot be read scores not-json and never stops the run; a provider's cut-off scores cut-off. The run log records the error kind as the outcome, as `dp bmo run` does.

To read the exact prompt of one case, run `--preview --case TASK/ID` and open `prompt.md` in its folder.

## Adding or refreshing a case

Canned answers are written from the real prompt, so they go stale when a task, a prompt template, the demo model or the sample code changes. `dp bmo eval --canned` (and the test that runs it) then fails; fix the case in the same change.

1. Write the case file under `cases/<task>/<id>.json`.
2. Run `dp bmo eval --preview --case TASK/ID SCRATCHDIR` and read `prompt.md`. It prints any problem with the case (an unknown ID, an expected ref that is not there).
3. Write `answers/TASK/ID/good.txt` the way a careful model would answer that prompt: cite every statement that names something, quote exactly, keep it short. Then add the bad kinds, each changing one thing, and list the kinds in `canned`.
4. Run `dp bmo eval --canned --case TASK/ID` until every verdict holds.
5. Run the whole `dp bmo eval --canned` and the tests.

Quotes must be exact text of the cited item (spaces and letter case ignored). An import file is applied in memory and each item is scored as an import draft's review would score it (the importer's ids and code paths, the import-edge check); entries the import leaves unchanged are not items, and a file the importer refuses is scored as written. In a good answer every item must reach verified or partly verified. File evidence is accepted only when the file, its lines and the name or quote are all found: it is forged when the file or the lines are not there, and misquoted when only the text is not found. A scan fact counts only when it is about that item by name or code path; one that is missing is forged, and one that exists but is about something else is unrelated (no support, not a failure). An object or relationship the model already has keeps its code paths, as in an import draft's review. Words like `token`, `secret` and `password` next to `=` in an evidence text are refused as secrets.
