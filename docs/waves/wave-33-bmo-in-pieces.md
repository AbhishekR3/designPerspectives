# Wave 33: BMO in pieces

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | **33a built** on `feat/w33a-turns` (turns and stored conversations in the chat; see "Two parts" below); 33b planned. **Split in two:** 33a is chat questions; 33b is import levels C2 and C3 and label suggestions in parts                                                                                                                                                                                                                                    |
| **Branch**      | `feat/w33-bmo-in-pieces`, from `main`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Size**        | M                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Release**     | 0.10.0 (with Waves 5, 14a, 15). Runs after 14a and before 15                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Depends on**  | [Wave 1](wave-01-review.md) (packs, citations, labels, the answer's "not shown" list). [Wave 14a](wave-14-retrieval-local-models.md) (the context window and its sources, the derived digest budget: its "Context window rule"). [Wave 25](wave-25-review.md) (the handoff and paste routes). Waves [15](wave-15-guided-import-interview.md), [20](wave-20-system-conversation.md) and [22](wave-22-digests.md) build on this wave's turns |
| **Owner items** | "Break larger runs into smaller manageable pieces; it is fine to use several back-and-forth conversations"; "the 32,000-token figure should follow the model's window"; "why a 24,000-token limit on code?" (COD-08, COD-09, COD-13)                                                                                                                                                                                                                           |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Two parts

Only some requests can be split: chat questions (a); import C2 and C3, and suggest-labels (b).

- **33a, built.** Turns, splitting and stored conversations in the chat. What it does is stated in [COD-09](../decisions.md#cod---09---bmo-chat-questions-about-named-objects-every-message-previewed).
- **33b, planned.** Import levels C2 and C3 and label suggestions in parts, merged into one draft.

Owner answers (33a):

- Stored chats are private to the person: the newest 50 per person and project, with secrets masked.
- One turn stays the default, with an offer to split. The plan of turns comes first only when one turn would be refused or would lose an object the person named.
- With no known window both old fixed limits go; only the run budget limits a turn ("limit not set").

Notes for later waves:

- Wave 15 uses the part result of 33b.
- Wave 19 filters stored answers.
- Wave 20 keeps its own committed state and uses turns only.
- Wave 22 supplies digests as smaller units.
- Wave 29 needs turns that are never stored.

## Goal

BMO works in **turns**. A turn is one previewed run: its pack, its manifest of what was included and left out, and its hash. A **conversation** is an ordered list of turns. A request larger than the model's window is split into turns that fit, each previewed and confirmed on its own, instead of being refused; a refusal is left only for one piece that cannot be split. The same turn works for every route: a direct provider, a local runtime, the handoff folder and the paste box. The fixed limits that stood in for a window go: the 24,000-token code cap of the chat and its 10-object limit.

## What exists today [Fact; re-anchor first]

- A run is one prompt, previewed; it is refused when the preview's hash does not match (`src/assistant/runTask.ts`, COD-08).
- Size limits: `runTokenLimit(budget) = budget + max(budget/2, 32,000)` (`src/assistant/settings.ts:100-103`); the chat caps code excerpts at `ASK_CODE_TOKENS = 24,000` (`runTask.ts:324`); `BMO_ASK_LIMITS` (`src/shared/types.ts:1895`) allows 10 referenced objects, 6 earlier turns of at most 6,000 characters, 16,000 characters of history.
- After Wave 14a: one window per model (typed, else read from a local runtime, else a shipped table of known model ids, else "limit not set"); it counts input plus a stated reply reserve; the digest budget is derived from it; the pass budget is a ceiling; a run over the window is refused (this wave turns that refusal into splitting).
- After Wave 25: the handoff writes one question per handoff file with earlier turns included; the paste box checks a reply at once.
- Import tasks run one C4 level at a time. Wave 15 (interview), 20 (rounds) and 22 (digests) each planned their own multi-part runs.

## Design [Proposal on the details]

1. **A turn** (`src/assistant/turns.ts`, new): selectors, the pack built by the server, the manifest, the window used, the hash. A turn is previewed and sent like today's run; nothing in the preview-and-hash rule changes.
2. **A conversation:** an id, a task kind, the ordered turns, and per turn the answer as BMO gave it (labelled, not checked as fact unless Wave 1's checker accepted its citations) and what the person typed. Stored in `.dp/bmo/conversations/<id>.json` (outside git, readable only by the account that runs dp). A later turn may carry earlier answers as a data block labelled "earlier answers from BMO". Waves 15, 20 and 22 keep their own state files and reference a conversation by id.
3. **The splitter:** when a request's estimate is above the window budget (Wave 14a's rule), dp plans parts from the pack's own units, never cutting an item in half: by object for a chat question, by container or component for an import level, using a stored digest (Wave 22) for a scope out of focus when one exists. The plan is shown first ("This needs 3 turns: …"); each part is previewed and confirmed on its own, with a "Preview next" shortcut. A final turn combines when the task needs one answer. One indivisible piece larger than the window is refused, naming the window, the piece's estimate and what to narrow.
4. **"Not shown" becomes a question back:** the answer's list of what it was not shown (Wave 1) is offered as "Ask again with X included", which starts the next turn with that item.
5. **Routes:** direct and local runtime send each turn; handoff writes one file per turn with the earlier turns included; the paste box shows each part numbered ("Part 2 of 3") with a copy button whose limit is the same window, and checks each reply before the next part is shown.
6. **Fixed limits removed:** `ASK_CODE_TOKENS` goes (code excerpts follow the window budget); the 10-object limit becomes a size-only rule, with a ceiling of about 50 objects in the UI for usability. With no window known ("limit not set"), both old fixed limits go too: only the run budget limits a turn, and the sheet says "limit not set".
7. **Earlier turns:** the chat's limits on earlier turns stay as they are; earlier turns that no longer fit are left out of the pack and listed in the manifest.
8. **A provider that still refuses as too long:** dp says so and suggests a lower window for that model (Wave 14a's message), and the conversation can resume from that turn.

## Determinism

| Output                                                        | Class              |
| ------------------------------------------------------------- | ------------------ |
| The plan of parts, the manifest per turn, the split, the hash | computed           |
| Each turn's answer                                            | proposed, labelled |

## Questions, options and answers

None open. Settled in COD-08, COD-09 and COD-13: turns and conversations built once here and used by Waves 15, 20 and 22; each part previewed and confirmed; the window rule of Wave 14a; the 24,000-token code cap removed; the 10-object limit replaced by a size rule with a UI ceiling of about 50.

## Stop and ask if

- A part's prompt would have to be confirmed before it can be shown (a "confirm the whole series" button would break "what was shown is what goes").
- Waves 15, 20 or 22 need a turn feature that this design does not give (say which, rather than adding a second mechanism).
- A route cannot keep earlier turns without storing an answer in git.

## Steps and agents

| #   | Step                                                                             | Agent · model            | Files                                                                                                                                      | Done when                                                            |
| --- | -------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| 1   | Re-anchor                                                                        | Explore · Haiku          | `src/assistant/` (runTask, tasks, settings, backends, handoffBackend), Wave 14a's window code, `ui/src/common/BmoSheet.tsx`, the paste box | Anchors confirmed                                                    |
| 2   | Turns, conversations, the splitter, the plan, removal of the fixed caps          | general-purpose · Opus   | `src/assistant/turns.ts` (new), `runTask.ts`, `tasks.ts`, `settings.ts`, `src/shared/types.ts`, `routes/bmo.ts`                            | Each part has its own preview and hash; no item is cut in half       |
| 3   | Routes: direct, local runtime, handoff per turn, numbered parts in the paste box | general-purpose · Opus   | `handoffBackend.ts`, `providerBackend.ts`, the paste box                                                                                   | Each route runs a three-part conversation in tests                   |
| 4   | UI: the plan, "Preview next", "Ask again with X included", the conversation list | general-purpose · Sonnet | `BmoSheet.tsx`, `ui/src/hooks/useBmo.ts`                                                                                                   | Keyboard reachable; `cd ui && npm run build` committed               |
| 5   | Tests (not the authors of 2 to 4) and evaluation cases                           | general-purpose · Sonnet | `tests/unit/bmo-turns.test.ts`, `bmo-api.test.ts`, `tests/browser/bmo.spec.ts`, `tests/bmo-eval/cases/` (Wave 30)                          | As listed below                                                      |
| 6   | Docs                                                                             | general-purpose · Sonnet | as in Docs                                                                                                                                 | All docs updated                                                     |
| 7   | Review                                                                           | the wave agent           | —                                                                                                                                          | `/code-review` (high) and `/security-review` findings fixed or named |

## Required in this wave

- New non-GET routes have `ROUTE_RULES` entries (`bmo.run`).
- Works in a hub and with `--read-only` (BMO runs are allowed there; nothing is written to the model).
- Nothing is sent without its own preview hash; a conversation file never holds a secret the preview masked.
- The public-surface snapshot gains the routes and the conversation file shape; the review file says why.
- Static export: BMO runs and conversations are out (they stay in `.dp/`).

## Tests

- With the fake backend and a small window: a request over the window becomes N parts; each part's preview and hash differ; sending part 2 with part 1's hash is refused; no item is cut; one indivisible piece over the window is refused with the window, the estimate and what to narrow.
- "Not shown" items become "Ask again with X included" and the next turn includes X.
- No window known: only the run budget limits a turn and the sheet says "limit not set".
- `ASK_CODE_TOKENS` is gone; a chat question with 40 objects runs (split if needed); 51 objects are refused by the UI ceiling.
- Handoff: one file per turn with earlier turns included; paste box: parts numbered, each reply checked.
- A provider "too long" reply suggests a lower window and the conversation resumes.
- Evaluation cases (Wave 30) for a split chat answer and a split import level.

## Docs

- **decisions.md:** edit COD-08 (turns, splitting instead of refusing), COD-09 (no code cap; size-only object rule), COD-13 (rounds, digests and numbered parts on one mechanism). Current state only.
- **README** (BMO section), **`.claude/CLAUDE.md`** code map (`turns.ts`, conversations), **docs/import-design.md** (large imports in parts), **manual-test-plan** (a split run with a real model), **docs/determinism.md** (rows).
- The wave's review file, with the notes for the release entry.

## Out of scope

- The round planner, the question cap and the memory of Wave 20; the interview of Wave 15; stored digests (Wave 22). This wave gives them turns.
- Confirming a whole series of parts at once.
- Summarising a whole repository without a person confirming each part.

## Start prompt

```
Run Wave 33 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-33-bmo-in-pieces.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
