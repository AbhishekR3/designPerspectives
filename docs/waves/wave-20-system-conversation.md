# Wave 20: A real back-and-forth about an existing system

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned: a true back-and-forth, with more questions as the code grows, built on Wave 33's turns. Ready after Waves 1, 2, 5, 15 and 33                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Branch**      | `feat/w20-system-conversation`, from `main` after Waves 15 and 33 are merged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Size**        | L. Split point: 20a is the round planner and the loop with the handoff and direct backends (steps 2 to 4); 20b is the actions that write to the model (step 5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Release**     | 0.13.0 (with Waves 14b, 13, 22; after Waves 14b and 22, the last of the group). The first to move after 1.0.0 if time runs out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Depends on**  | Wave 1 (templates, packs, citations, labels), Wave 5 (key code and code search), Wave 15 (the guided import and `interview.json`, which holds the answers and the person's context; there is no separate context file), **[Wave 33](wave-33-review.md) (turns, conversations and window-driven splitting: this wave does not build its own turn mechanism; it uses turns only and keeps its own committed state)**, [Wave 26](wave-26-review.md) (permissions) and [Wave 19](wave-19-lenses-for-roles.md) (the hiding filter). Wave 7 (model coupling), Wave 2 (notes), Wave 14b (the word index for choosing excerpts), Wave 14a (the context window, merged in 0.10.0) and Wave 22 (digests of the parts not in focus) improve it and are not required. [Wave 30](wave-30-review.md) gets each round kind as evaluation cases |
| **Owner items** | Feature H and the vision's opening problem: "understanding an existing system architecture/codebase is difficult"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave. Also read [../import-design.md](../import-design.md) (what the import is for and what matters to C4 at each level).

## Goal

Understanding an existing system is a conversation, not one question about one scope. dp and BMO talk with the person in rounds. Each round looks at one part of the system, says what BMO sees, and asks the person what the code cannot say. The bigger or more tangled the system, the more rounds and questions there are, and the person can always ask for more or stop. What the person says carries into later rounds and can end up as notes, decisions or model changes, only when the person says so.

## What exists today [Fact]

- **BMO chat** (COD-09): ask about named objects; every message is previewed (the exact prompt and its hash) and sent only when confirmed (COD-03). A chat message has no fixed cap on code since Wave 33a.
- **Turns and sizes come from Wave 33.** A scope that does not fit the model's window is split into further turns there; the run limit follows the window (typed, read from a local runtime or from the shipped table), not a fixed 32,000 tokens.
- **Import tasks** work one C4 level at a time, with a scan that decides what it can without a model (`src/import/scan.ts`, `analysis.ts`).
- **The checklist** (REC-05) already holds BMO's questions from an import (`checklist.ts` `addFromImport`).
- **The guided import** (Wave 15, built, COD-17) is an interview that needs no LLM: plain questions, then approve or correct what dp found, one draft per level. Its answers and the person's context are in `architecture/import/interview.json` (`src/import/interviewState.ts`). BMO can add suggestions to the questions and ask its own; the prompt block `person-context` (`src/assistant/personContext.ts`) takes plain texts and files, so this wave can use it.
- **Answers a person types** reach BMO as user text inside data blocks, never in system text (`prompts.ts`, `tests/unit/bmo-core.test.ts:89`).

## Design [Proposal]

1. **Rounds, planned by dp.** A round is one BMO run with one scope: the system, then each container, then the components that matter in it. dp plans the rounds from facts, with no model: the number of containers, components and files, unmapped code, key code pinned or missing (Wave 5), and, where Wave 7 is merged, the model's cycles and coupling. None of these needs a language reader. A small system gets a few rounds; a large one gets one per container and extra rounds where the facts show something tangled. The plan is shown as "Round 3 of about 12", and the person can add a round for any object ("go deeper here") or skip one.
2. **Every round is previewed and confirmed**, as everywhere (COD-03): the sheet shows the prompt, the files and bytes, and a hash. A plan of rounds is not a blanket permission. Each round stays under the run limit by construction: Wave 33 splits a scope that would not fit into further turns, each previewed, and dp never sends a cut-off one. Wave 20 adds the round planner, the question cap, the memory block and the UI on top of Wave 33's turns; it does not own the splitting.
3. **A fixed template per round kind** (Wave 1's registry): system overview, container, component, and "follow up". Each has a version and its own answer shape. The follow-up kind (20b, optional) asks whether a code finding breaks an accepted decision, using Wave 11's `check-decisions` on model and code.
4. **The answer is two lists, both checked.**
   - **Statements** with citations, checked by the Wave 1 verifier, shown with the usual labels.
   - **Questions for the person**, each `{id, text, kind: choice or text, options, why, cites}`. A question must say what prompted it ("`billing/` imports `orders/` in 14 places but the model has no line"); a question without a cite is marked "no evidence given". dp can drop a question that asks for something the scan already knows.
5. **More questions as the system grows.** The number of questions allowed in a round is computed: a base, plus a step for the scope's size and for each tangle found (model cycles, unmapped code, components with no key code), up to a cap. The person can raise the cap, ask "more questions" in a round, or press "enough". BMO is told the cap in the prompt, and dp discards extra questions beyond it.
6. **The person answers** by choice or text, or skips, or says "I don't know". Skipped and unknown stay visible as open.
7. **Memory between rounds.** A fixed block, "What you told me", holds the person's answers in order, as user text in a data block, within a budget (the oldest are dropped whole and listed in the manifest). The statements BMO made earlier and the person accepted are carried the same way.
8. **Nothing is written until a button is pressed.** After a round the person can:
   - **save an answer as a note** on an object (`dp.notes`; needs `edit` on main or `draft.edit` in a draft); hidden if Wave 2's notes are not built;
   - **turn the round into model changes**: an import file for the objects it found or corrected, through the existing import path, check and review (COD-02, COD-03), so it ends in a draft. For a large repository this writes into one draft per container;
   - **propose a decision** from an answer (the `decision-from-draft` path, in a draft; or on main with `decision.propose`);
   - **add an open question to the checklist** (the existing route).
9. **State.** `architecture/import/conversation.json`, next to `interview.json`, outside the model, fixed key order: the plan, each round's selectors and hash, the person's answers and who gave them, and what was saved where. It never holds a prompt, a code excerpt or a secret (the prompt is rebuilt from selectors and answers).
10. **Every backend.** With the handoff backend, a round is one question per handoff file (earlier turns included; the paste box checks the reply), and the loop reads the same answer shape. With a direct backend or the `command` backend, it is one call per round.
11. **Where it lives in the UI.** "Talk it through" on the Import page and in a diagram's menu: a column of rounds, the current round's statements with chips, its questions as cards ("question 2 of 5 in this round"), and buttons: answer, skip, more questions, go deeper, enough.
12. **The checklist.** The in-app "Importing a codebase" starter list gets an item "Talk through the system with BMO until you're satisfied" that dp ticks itself when every planned round is answered, skipped or marked enough. It is a checklist item, not a model change. The 1.0.0 release checklist ([../release-1.0.0-checklist.md](../release-1.0.0-checklist.md)) gets the same wording.

13. **Permissions.** Running a round needs `bmo.run`. A writing action needs the permission of what it writes (`edit` on main, `draft.edit` in a draft, `import`, `decision.propose`, `checklist`). Routes follow the `ROUTE_RULES` pattern with those permissions.
14. **What BMO may use.** The planner's facts and the memory block add the project's decisions and comments through the same pack builder, with Wave 19's filter: a round never carries what the person may not see. A file outside dp (a referenced `local:` file) is read only when the person picks that one file for that run; it is masked, previewed and hashed.
15. **A model that is not set up.** "Talk it through" shows the computed round plan without an LLM and says "this needs an LLM" on the first BMO step.
16. **Demo.** A canned two-round conversation in the demo tour (real when an LLM is connected).

## Determinism

| Output                                                    | Class                                |
| --------------------------------------------------------- | ------------------------------------ |
| The round plan, the question cap, the packs, the verifier | computed                             |
| BMO's statements and questions                            | proposed, labelled, cited            |
| The person's answers                                      | the person's own text, kept as typed |

## Decided

- The person answers in a round before the next is previewed, so every round sees the answers; "ask me everything now" in one go is not built.
- The facts that plan rounds include import cycles only where Wave 5's reader finds them (approximate). The person's context from Wave 15 (the `context` of each section in `interview.json`: a text and the files it names) joins "What you told me", inside data blocks after redaction.
- The checklist item is both the in-app list item and the 1.0.0 release checklist line.

## Stop and ask if

- One indivisible piece (a single file or object) does not fit the window even for Wave 33's smallest turn. Say so; do not cut it.
- The conversation file would need to hold a prompt, an excerpt or a secret.
- A question's answer would be written into the model without a button press, or labelled in the model as BMO's (COD-02, COD-03 forbid it).
- The person asks for the plan to run without a preview per round.

## Steps and agents

| #   | Step                                                                                            | Agent · model            | Files                                                                                                                                               | Done when                                                                                 |
| --- | ----------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | Re-anchor                                                                                       | Explore · Haiku          | The files in "What exists today"                                                                                                                    | Anchors confirmed or corrected                                                            |
| 2   | Design check: round planner and question cap                                                    | Plan · Opus              | `src/import/analysis.ts`, `src/assistant/runTask.ts`, `contextPack.ts` (Wave 1)                                                                     | One agreed rule for rounds and the cap, with worked examples on the demo and two fixtures |
| 3   | Planner, templates, memory block, answer shape and verifier (packs and turns come from Wave 33) | general-purpose · Opus   | `src/assistant/conversation.ts` (new), `prompts.ts`, `tasks.ts`, `runTask.ts`, `citations.ts`                                                       | Byte-stable packs; cap enforced; answers verified; text in data blocks only               |
| 4   | State, routes, CLI                                                                              | general-purpose · Sonnet | `src/server/routes/bmo.ts` or a `conversation` area, `src/server/auth.ts`, `src/shared/types.ts`, `src/cli.ts`, state reader                        | `ROUTE_RULES` entries; state byte-stable                                                  |
| 5   | Actions that write: note, import file, decision, checklist                                      | general-purpose · Opus   | `modelEdits.ts`, `src/import/importer.ts` path, `decisions` path, `checklist.ts`                                                                    | Each writes only on a press and only with the permission above                            |
| 6   | UI                                                                                              | general-purpose · Sonnet | `ui/src/pages/ImportPage.tsx`, `ui/src/common/` (a `Conversation.tsx`), `hooks/useBmo.ts`                                                           | Keyboard reachable; every round previewed                                                 |
| 7   | Tests (not the authors of 3 to 6)                                                               | general-purpose · Sonnet | `tests/unit/conversation*.test.ts`, `tests/browser/conversation.spec.ts`                                                                            | As listed below                                                                           |
| 8   | Docs and checklist item                                                                         | general-purpose · Sonnet | decisions.md, the review file (notes for the release entry, not the CHANGELOG), CLAUDE.md, README, `checklist.ts` `STARTERS`, the release checklist | Docs and both checklists updated                                                          |
| 9   | Review                                                                                          | main session             | —                                                                                                                                                   | `/code-review` (high) and `/security-review` findings fixed                               |

## Required in this wave

- **Routes.** Each new non-GET route has a `ROUTE_RULES` entry naming its permission (`bmo.run` and the writing permissions above).
- **Hub.** BMO settings are hub-level (`bmo.settings`); the conversation is per project.
- **Read-only mode.** Only `open` and `bmo.run` are held, so rounds still run and every writing action is refused.
- **Security model.** In CONTRIBUTING: answers are user text in data blocks; the conversation file holds no prompts or code; every round is previewed.
- **Static export.** Not included (BMO runs stay out by default).

## Tests

- **Turns.** A round that does not fit the window is split by Wave 33's mechanism; no code of its own is tested here beyond the round plan.
- **Planner.** Same facts, same plan; a bigger fixture gets more rounds and a higher cap; the person's "go deeper" adds a round.
- **Cap.** Extra questions beyond the cap are dropped; "more questions" raises it.
- **Packs.** Byte-identical; "What you told me" within budget, oldest dropped whole and listed; text never in system text (the existing test).
- **Verifier.** A question with no cite is marked; a forged cite is refused.
- **State.** Round trip byte-stable; no prompt, code or secret in it.
- **Actions.** None writes before its button; a person without the needed permission is refused; the import file passes the existing checks.
- **Checklist.** The item ticks when every round is answered, skipped or "enough".
- **Browser.** With the fake backend: run two rounds, answer, go deeper, press enough, save an answer as a note.

## Docs

- **Decision entry:** edit the BMO entry (COD) to state the conversation: rounds, question cap, memory, actions, state file. **The review file** (not the CHANGELOG, which the release change writes), **CLAUDE.md** (`conversation.ts`, `Conversation.tsx`), **README** (BMO section).
- **docs/determinism.md:** rows. **checklist.ts** `STARTERS` and the release checklist: the checklist items. **Wave 30:** each round kind gets evaluation cases.

## Out of scope

- The splitting of a large scope into turns (Wave 33).
- Questions asked without a preview.
- Voice or email.
- Keeping BMO's chat history across sessions beyond this file.

## Start prompt

```
Run Wave 20 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-20-system-conversation.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
