# Wave 36: An MCP server for coding agents

|                |                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Status**     | Planned. Needed for 1.0.0 (PRO-12). The scope is settled; details marked [Proposal] are the wave agent's             |
| **Branch**     | `feat/w36-mcp`, from `main` after Wave 29 is merged                                                                  |
| **Size**       | M–L, in two parts: 36a reading, 36b proposing [Proposal]                                                             |
| **Release**    | 0.14.0 (with Waves 37, 21b and 29)                                                                                   |
| **Depends on** | [Wave 13](wave-13-review.md), [Wave 22](wave-22-review.md), [Wave 20](wave-20-review.md), [Wave 26](wave-26-review.md) and [Wave 19](wave-19-review.md) (all built); Wave 29 |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A person's own coding agent connects to dp over the Model Context Protocol (MCP) and does three jobs:

1. **Build what was designed:** read a draft's coding plan, write the code, check the progress.
2. **Keep to the design:** before a change, ask about a part, its connections, decisions, contracts and who else uses them.
3. **Keep the model true:** after a change, propose additions, changes and removals in a draft, which a person applies.

A tool is added only when one of these jobs needs it and neither the terminal commands nor `dp context --write` serves it as well.

## What exists today [Fact; re-anchor first]

- `dp context`, `dp find`, `dp check`, `dp plan` and `dp context --write` give this data with no LLM.
- The app has routes that add, change and delete in a draft (`X-DP-Model: draft:<id>`). `ROUTE_RULES` (`src/server/auth.ts`) gives each changing route a permission, `READ_FILTERS` (`src/server/readFilters.ts`) says how each route filters, and `core/visibleEdit.ts` carries an edit made by someone who does not see everything.
- `src/export/snapshot.ts` already runs the app inside its own process.
- `dp import` adds and updates; its file cannot express a removal.
- A draft's undo history is in the memory of one process. When the files change on disk, `Project.load` empties it.
- Without sign-in no draft counts as anyone's own (`draftRight`), so a role with `draft.edit` and not `draft.edit.any` could change none.
- The server has three runtime dependencies (Wave 13, Q13.1).

## Design [settled; details marked Proposal]

### Command and transport

`dp mcp [PATH]` or `dp mcp --hub DIR`, over standard input and output: the AI app starts it, no network port is opened. It runs the app in process on the project's files and works with or without `dp serve`.

### Tools

| Tool            | Job  | What it does                                                                                               | Permission                                                    |
| --------------- | ---- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `search`        | 2    | Parts, decisions, notes and files by words                                                                 | `open`                                                        |
| `get_context`   | 2    | No target: an overview. A part, a relationship or a file path: connections, decisions, contracts, consumers | `open`                                                        |
| `get_plan`      | 1    | No draft: the list of drafts. A draft: its coding plan and progress                                        | `open`                                                        |
| `check`         | 1, 3 | Findings of main or a draft                                                                                | `open`                                                        |
| `propose_draft` | 3    | A list of additions, changes and removals, written to a new or an existing draft                           | `draft.create` for a new one, `draft.edit` / `draft.edit.any` |

With a hub every tool takes a project, and `search` with no project lists them [Proposal].

No tool applies or discards a draft, changes main, commits, pushes, runs BMO, tests calls, or touches credentials, roles or settings. dp is not an MCP client.

Resources and prompts are not built. Whether to add them is reviewed before 1.0.0 ([release-1.0.0-checklist.md](../release-1.0.0-checklist.md)).

### Changes and removals

- `core/batch.ts` runs every operation in one `ctx.edit` through `modelEdits.ts`: all or nothing, one undo step, no second set of model rules. Two routes use it: `POST /api/edits` for a draft that is there, and `operations` on `POST /api/drafts` for a new one, which is gone again when its batch fails. At most 500 operations.
- Operations: add, change and remove an element or a relationship. Flows and decisions are left out, and so are ratings, cost, run addresses, OTel names, sensitivity, links and attachments. A note is added to, never written over.
- For a draft that is there, the agent sends the version it read. When somebody changed the draft since, dp refuses and says to read it again.
- A removal takes what belongs to the object with it (its parts and their lines). The answer lists everything that went, not only what was named.
- The MCP layer refuses any request that is not about a draft.
- A person reviews the draft as a whole and may edit it before applying.

### Changing a draft the person made

- The agent may change any draft its role allows, the person's own included. Without sign-in every draft on the computer counts as the person's, so `draft.edit` is enough. With `--user`, that person's drafts are their own and others need `draft.edit.any`.
- dp keeps one copy for each run of an agent's changes (`.dp/trash/drafts/<id>/<n>/`, `core/draftCopies.ts`): the draft and its copy of main before the agent began, and the draft as the agent left it. The last 5 runs, at most 30 days. A new run begins when somebody else changed the draft in between.
- The draft shows that an agent changed it. **What the agent changed** lists each change with **Edit** (the part opens with its panel) and **Take out** or **Bring back** (only that change is undone, with what depends on it, which dp names). **Put back…** takes the draft to where it was before the agent began. Each is one undo step.
- An apply is refused when the draft or main changed after the person saw the preview, so nobody applies a change of an agent that the open dialog did not show.
- The coding plan follows the draft, so a change by the agent also changes what `get_plan` asks it to build. The answer of `propose_draft` says so for a draft that has a plan [Proposal].

### Role

- `--as ROLE`, or with sign-in on `--user NAME`, whose role in each project is looked up (required then; `--as` is refused).
- With neither, the server only reads. As soon as a role has a "Cannot see" list, one of them is required, as for `dp context`.
- The role's accepted definition decides, through the same `decide()` and visibility rules as the app. The Viewer preset reads and cannot propose; no role can apply.
- The agent acts as a person with a name of its own (`AgentAuth` in `server/auth.ts`), because a request without a person counts as "sees everything" in several places. It gets the routes of a short list only, holds no hub permission, and its server never writes the main model, syncs the catalog or clears up.
- The role keeps the agent inside it. It is not protection against the person at the computer, who can change the setting or open the files. The docs say this plainly.

### Turning it on

- A project needs one OK on this computer before the server answers about it: `dp mcp accept [PATH]`, recorded next to dp's key file, outside every project (`core/acceptRecord.ts`).
- The OK holds the role or the name, a hash of what the role may do and see, and the code folder. A change of any of them needs a new OK, so settings that come with a cloned repository cannot start the server, raise the role or point it at another folder. `dp mcp accept` asks in a terminal and has no `--yes`; `dp mcp revoke` takes the OK back.
- `dp mcp PATH` for a project of a hub is refused and names `--hub DIR`: the sign-in and the switch belong to the hub.
- With **Use an LLM** off, every tool refuses and says why.
- What the server reads out goes to whatever model the AI app uses, with no preview as a BMO run has. Text from the model, notes and decisions is marked as data, not instructions [Proposal].

### Protocol library

The official version 2 server library (`@modelcontextprotocol/server` 2.6.0), which adds itself, its core package, `zod` and `@opentelemetry/api`. Tried on 2026-12-29: one server answered clients of 2024-11-05, 2025-03-26, 2025-06-18, 2025-11-25 and 2026-07-28.

### Two programs, one project

`core/modelLock.ts`: every save of the main model or a draft takes a lock for as long as it reads, changes and writes. One lock for each project, in a private folder under `.dp/`. A lock whose program is gone is taken over at once, any other after 30 seconds. Where no lock can be made the app saves as before, and an agent may not propose.

### AI apps for 1.0.0

Claude Code, Claude Desktop, VS Code, Cursor and Codex CLI. Each is tried by hand before the release; one that could not be tried is named as not tried.

## Determinism

| Output                                   | Class                    |
| ---------------------------------------- | ------------------------ |
| What the reading tools return            | computed                 |
| What an agent proposes through a draft   | proposed, person applies |

Add the rows to `docs/determinism.md`.

## Questions, options and answers

Settled with the owner on 2026-12-28 (PRO-12): the three jobs and their tools; proposals may remove; the role limits the agent and is not protection against the person; one OK per project on this computer; "Use an LLM" off also stops the server; the agent may change the person's drafts; a draft is reviewed as a whole.

Settled with the owner on 2026-12-29, after the design check:

- **Two programs saving one draft can lose a change** (the third "Stop and ask" below was met: dp had no lock between two processes). Options: a short lock file; only looking again before saving; refusing while `dp serve` runs. Answer: the short lock file.
- **What "Put back" returns to.** Options: before the agent began (one copy for each run); before each single change. Answer, word for word: "Have a put back to before the agent began as recommneded. Also give an easy way to make tweaks to what the agent recommended in the draft".
- **Trying the AI apps.** Only Claude Code and Claude Desktop are on the owner's computer. Options for Claude Desktop: leave it to the owner; let the wave agent edit its settings. Answer: leave it to the owner. Claude Code is tried on a scratch copy.

## Stop and ask if

- The library cannot serve both older and newer apps, or brings more than the four packages named.
- A tool needs a permission or a route rule that the app does not have.
- Two processes writing the same draft can lose a change.

## Steps and agents

| #   | Step                                                                                              | Agent · model                    | Done when                                               |
| --- | ------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------- |
| 1   | Re-anchor; try the library with a tool that does nothing, against an older and a newer client     | the wave agent                   | Library chosen, or asked                                |
| 2   | Design check                                                                                      | architect-reviewer · Opus        | Findings answered                                       |
| 3   | 36a: `dp mcp`, the OK, the role, the switch, the four reading tools, hub                          | typescript-pro                   | Tests of 36a pass                                       |
| 4   | 36b: the batch route, `propose_draft`, the copy before a change, the mark on the draft            | typescript-pro, ui-specialist    | Tests of 36b pass; `static/` rebuilt                    |
| 5   | Tests (not the authors of 3 and 4)                                                                | test-automator                   | As listed below                                         |
| 6   | Each of the three jobs done once by a real agent on a scratch copy of the demo                    | the wave agent                   | What it got wrong is fixed or named                     |
| 7   | Docs                                                                                              | docs-drift-editor                | All docs updated                                        |
| 8   | Review                                                                                            | the wave agent                   | `/code-review` and `/security-review` fixed or named    |

## Required in this wave

- The batch route has entries in `ROUTE_RULES` and `READ_FILTERS`; on main it needs `edit`, and the MCP layer never sends it there.
- Nothing but protocol messages on standard output; errors go to standard error.
- The public-surface snapshot gains the command, the flags and the route; the review file says why.

## Tests

- Without the OK, every tool refuses; an OK for one role does not serve another.
- Without a role the server only reads; `propose_draft` with the Viewer role is refused and writes nothing.
- With a "Cannot see" list, no tool returns a hidden part, and a removal by such a role cannot take or name one.
- A batch with one bad operation leaves the draft byte for byte as it was, and leaves no new draft.
- A removal lists everything that went; main is unchanged by every tool.
- The copy before a run can be put back, also after a person's changes and after an update from main; one change can be taken out, and a removal brought back.
- An apply with an old preview is refused.
- `dp serve` running: the app shows the agent's change, and two writers lose nothing.
- "Use an LLM" off: every tool refuses.

## Docs

- **user-guide:** setting up each AI app, the tools, the role and the OK. **README:** one short part.
- **CONTRIBUTING** security model: the server, what leaves with no preview, what the role does and does not protect.
- **decisions.md:** edit PRO-12 to what was built. **`.claude/CLAUDE.md`** code map, **manual-test-plan**, **docs/determinism.md**, **demo/README.md** (a tour stop).
- The wave's review file, with the notes for the release entry.

## Out of scope

- Resources and prompts (reviewed before 1.0.0); dp as an MCP client; serving over a network.
- Applying a draft, committing, pushing, BMO runs, System Testing, metrics and the checklist as tools.
- Proposing flows or decisions; applying a part of a draft (one change can be taken out of it first).

## Start prompt

```
Run Wave 36 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-36-mcp.md, and follow them: branch from main as the header says, run the
steps with the agents in the table, brief each subagent with files and line ranges and the
words "never run git stash, never push", run the checks, update the docs, and commit by path.
Stop and ask me if a "Stop and ask if" condition is met or an answer this wave needs is
missing.
```
