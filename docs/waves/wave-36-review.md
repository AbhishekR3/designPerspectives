# Wave 36 review: an MCP server for coding agents

|               |                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Wave**      | 36, an MCP server for coding agents; changes to PRO-12, COD-08, COD-14, DRF-01, DRF-03, SEC-04, HUB-05 and HUB-07               |
| **Release**   | 0.14.0 (with Waves 37, 21b and 29), the last of its group                                                                      |
| **Branch**    | `feat/w36-mcp`, in a worktree of its own                                                                                       |
| **Merge**     | PR #127, merge commit `3ae365cc`, December 29, 2026                                                                            |
| **Size**      | planned M to L in two parts; built larger, as one branch: about 9,800 lines added in `src/` and `ui/src/`, and 12,400 in `tests/` |
| **Real runs** | A real coding agent (Claude Code with Sonnet 5.6) did each of the three jobs on scratch copies of the demo                      |

## What was built

A person's own coding agent can connect to dp over the Model Context Protocol (MCP). It reads the model while it writes code, and it proposes changes in a draft. A person looks at what it changed, tweaks it, takes single changes out, or puts the draft back, and applies it or not. The agent never changes the main model.

### Connecting an agent

`src/mcp/`, `src/server/agentAuth.ts`, `src/core/mcpAccept.ts` (PRO-12, SEC-04).

1. **`dp mcp [PATH]` or `dp mcp --hub DIR`.** The AI app starts it and talks to it over standard input and output. No port is opened. It works with or without `dp serve`.
2. **One OK for each project on this computer.** `dp mcp accept` shows what the agent may see and do, asks in a terminal, and prints the lines for the AI app. The OK is kept outside every project. It holds the role or the name, what the role may do and see, the code folder and the folder of the users file: when one of them changes, a new OK is needed. `dp mcp revoke` takes it back.
3. **A role limits the agent:** `--as ROLE` with sign-in off, `--user NAME` with sign-in on. With neither it only reads, and it gets nothing where sign-in is on or a role has a "Cannot see" list. It gets the routes of a short list, whatever its role holds.
4. **Asked again at every call:** the OK, the role, sign-in, and **Use an LLM**, which turns the agent off too.

### The five tools

5. `search`, `get_context`, `get_plan`, `check` and `propose_draft`. The tools call dp's own routes, so those stay the one place where permission and visibility are decided.
6. **What the agent reads** (`src/assistant/agentContext.ts`, `dataBlocks.ts`, `src/mcp/answers.ts`): an overview, or one part with who uses it, its contracts, data, decisions and code. For a file, the part that it belongs to. Every text of the model stands in a fenced block, is masked, and is told to be data. An answer has at most 40,000 characters and says what was left out.
7. **What the agent proposes** (`src/core/batch.ts`, `batchEdit.ts`): a list of at most 500 changes, all or none, in a new draft or in one that is there. The answer names what went with a removal (at most 200 lines, the rest is counted) and how the coding plan moved. When somebody changed the draft since the agent read it, dp refuses and says to read it again.

### What the agent changed

`src/core/draftCopies.ts`, `agentStep.ts`, `agentChanges.ts`, `takeOut.ts`, `ui/src/drafts/AgentChanges.tsx` (DRF-01, DRF-03).

8. **A mark on the draft:** "Changed by an agent, 5 min ago", in the list and in the strip.
9. **What the agent changed** lists each change with the texts before and after. **Previous** and **Next** show each on its diagram. **Edit** opens the part. **Take out** undoes this one change and names what goes with it; **Bring back** does the same for a removal, with the steps of flows that it took.
10. **Put back…** takes the whole draft to how it was before the agent began. Each of them is one undo step.
11. dp keeps a copy from before each run of an agent's changes: the last 5 runs, for 30 days, in `.dp/trash/drafts/`. Older ones go at the next start of dp or after an apply.
12. **An apply takes only what its dialog showed.** When the draft or the main model changed meanwhile, dp refuses, says so and shows the new state.

### An agent decides nothing about who sees what

`src/core/intoView.ts` (SEC-04).

13. A list of an agent's changes is refused when people with a "Cannot see" list would see something after the apply that they do not see now: a part, a line, a decision, a flow, a note, or code. A tag that such a list names stays on its part.
14. When a person changes the main model or a list later, the Apply dialog says what a draft that an agent changed would show. It stops nothing.
15. An agent starts no new draft while 50 are open that an agent made or changed, and makes no draft larger than 20 MB, or than three times its copy of the main model if that is more.

### For everyone, also without an agent

16. **Two dp processes on one project lose nothing of each other.** Every save of the main model or a draft takes a short lock (`src/core/modelLock.ts`, `.dp/lock/`). A lock whose process on the same computer is gone is taken over at once, any other after 30 seconds. A save waits at most 5 seconds.
17. **A new draft is there whole or not at all,** also when dp is stopped while it makes one.
18. **Opening a diagram for the first time is no change of a draft any more.** Before, two sides that only opened the same diagram could conflict in an apply.
19. **The import review** says "Nothing was changed" only when that is true.
20. **A large model saves faster:** see "Speed and memory".
21. **A list of changes says the steps of a flow in words,** and only those that differ.
22. **When somebody else removes the part that you have open,** a form with a Save button stays until you save or discard it.

### Public surface

New, each because the wave needs it (`npm run surface:update`):

- The commands `dp mcp`, `dp mcp accept` and `dp mcp revoke`, with `--as`, `--user`, `--users`, `--hub`, `--code-root` and, for `accept` and `revoke`, `--project`; exit codes 0 (done) and 1 (refused).
- `dp context --for agent`: a person can read what an agent gets.
- Routes: `POST /api/edits` (`edit`), `GET /api/drafts/:id/agent-changes` (`open`), `POST /api/drafts/:id/take-out` and `/put-back` (`draft.edit`).

Existing routes answer more: `GET /api/context` (`file=`, `for=agent`, and the overview with no target), `GET /api/find` (`kinds`, `limit`), `POST /api/drafts` (`operations`), `GET /api/drafts/:id/plan` (`version`), `GET /api/drafts/:id/apply-preview` (`of`, `shows`), the drafts of `GET /api/state` (`agent`), and the apply (`of`, 409 when it is another state now). No permission and no `dp.*` key is new. `draft.json` may hold `agent: {at, by}`, and a draft without it reads as before.

New runtime packages: `@modelcontextprotocol/server` 2.6.0 with its core package, `zod` and `@opentelemetry/api`. Only `dp mcp` loads them.

### The docs

The user guide has a section [Connect a coding agent](../user-guide.md#connect-a-coding-agent) with a table for five AI apps. New or changed are also the security model in [CONTRIBUTING.md](../CONTRIBUTING.md), `docs/architecture.md`, `docs/determinism.md`, `docs/agents-template/AGENTS.md`, stop 38 of the [tour](../../demo/README.md), and MT-DRAFT-837 to 855 in the [manual test plan](../manual-test-plan.md).

**README:** a new short part, "Let your coding agent use the model", and one sentence under "Good to know": an agent that you allowed reads without a preview. About 15 sentences are shorter, so that the page stays within its limit of 1,500 words. No new picture.

## How it was checked

- **CI.** The full CI steps, run on this computer, passed on the last commit that changes code (`da0961c7`): 13,191 unit, API and command-line tests and 1,410 browser tests, with no failure. Only documentation changed after it. In two runs before it, three time limits were passed; in the last one, and alone, each of them holds.
- **Tests.** 492 more than before the wave (344 unit, 96 API, 26 command line, 26 browser), 11,039 in all in `tests/TESTS.csv`, where a test that runs over a list is one row. Most are in new files: 21 whose names begin with `agent-` or `mcp-` in `tests/unit/`, and `batch`, `cli-mcp`, `draft-copies`, `draft-same-name`, `edits-route`, `model-lock` and `version-looks` beside them; `agent-changes` and `agent-changes-a11y` in `tests/browser/`.
- **Two real programs.** `dp serve` over HTTP and `dp mcp`, 200 accepted saves each on one draft, with a third reader all the time: nothing was lost and no file was half written. With the lock taken out, the same test failed five times out of five and lost 29 to 54 of 360 changes.
- **Stopped at every write.** `dp mcp` was ended by the system at each call that puts a file in place. The next save works, and the draft and its mark agree.
- **Random runs.** Over 900 random lives of a draft (agent and person in turn, take out, put back, undo, update from main, apply), 600 random lists held against what a role cannot see, and 18,000 random lists that give the same result as before the speed work.
- **The demo.** `npm run make-demo` changes nothing beyond the wave's own tour text.

### The three jobs, by a real agent

Claude Code with Sonnet 5.6, on scratch copies of the demo, three rounds. The first two found faults, which are repaired; the third was stop 38 of the tour, with the lines exactly as `dp mcp accept` prints them, on the code before the last small repairs (`53366fe6`).

| Job                                      | What the agent did in the last round                                                                                                                                                                                        |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build what a draft designs               | Read the plan, said that dp cannot check its two steps because the draft names no code paths, and found that the design goes against accepted decision 0002. In an earlier round it also wrote the code: 5 new files, 2 changed |
| Keep to the design                       | Named the Single-Page Application as the user of the contract, and said that the model does not say whether the Mobile App uses it too                                                                                       |
| Propose a change                         | Made a draft with the new container and its lines, checked it, and named the two steps of a flow that a person has to add again. Both files of the main model stayed byte for byte the same                                  |

What the first rounds showed: "0 to do" was read as finished although dp could not tell; a name such as "session-cache" was hidden as if it were a secret; the agent was not told that it cannot put back the steps of a flow.

### Speed and memory

Measured by `performance-engineer` on one computer, best of five, on a model of 5,000 elements and 20,000 lines:

| What                                              | `main` before the wave | The wave before the speed work | Now      |
| ------------------------------------------------- | ---------------------- | ------------------------------ | -------- |
| Save one description                              | 745 ms                 | 742 ms                         | 127 ms   |
| Preview of an apply                               | 992 ms                 | 1,157 ms                       | 349 ms   |
| Apply a draft                                     | 1,815 ms               | 2,022 ms                       | 530 ms   |
| An agent's list of 500 changes, new draft         | -                      | 10,464 ms                      | 1,397 ms |
| Memory of `dp mcp` after 200 calls                | -                      | 1,575 MB                       | 628 MB   |

The lock costs about 0.2 ms a save. `dp mcp` answers its first question 0.3 s after its start with the demo, and 0.6 s with the large model. Three new budgets in `tests/unit/scale.test.ts` guard the saves.

### The reviews

1. **Before the build:** the design was read against the decisions and the code (`architect-reviewer`), and the owner approved the plan.
2. **First look** (`security-auditor` and `code-reviewer`): no way to the main model and none without an OK. Two medium findings: a hidden part could be shown by an agent's draft in six ways beside taking off its tag, and the text of a refusal went out unmarked. Also: taking out a change deleted a part that a person had moved, and opening a diagram made a version count as changed. All are fixed.
3. **Second look at those repairs** (`security-auditor`): one medium and eight low. Medium: a file that main closed later could be opened by a draft. Fixed, with the sentence in the Apply dialog; one older low one is a limit below (15).
4. **Accessibility** (`accessibility-tester`): 11 problems of the new page and 3 older ones, all fixed, each with a test that fails without the repair.
5. **Tests by an agent that wrote none of the code:** no lost change, no broken file and no hidden part in any answer. Three faults: a take-out said that it was done when nothing changed; a new draft was left half made when dp was stopped; and a demo hub that was made again kept the old OK. All are fixed.
6. **`/code-review`, high, on the whole change:** three findings, all fixed. A draft that an agent made without a change had no mark, the lines for the AI app did not name the folder of the OK when `XDG_CONFIG_HOME` is set, and the list of tests was old.
7. **`/security-review` on the whole change** (`security-auditor`): nothing high or medium, two low. The rest of a value of several words behind a name such as "DB password" was shown, and a secret that the end of a search result cut through was not recognised. Both are fixed, and so is a gap that the check of this file (9) found beside them: a secret with nothing but the name of its part to tell it could show its first 6 characters at the end of a search result.
8. **A look at the repairs of 5 and 6** (`code-reviewer`): four findings, all fixed, each with a test that fails without its fix. A new draft under the name of one that another dp had discarded got the undo steps of the old one; an agent's second proposal under such a name was refused once, with a wrong reason; where there can be no lock, two programs could delete each other's new draft; and a change that came back together with another one was listed as not taken out.
9. **The docs:** every sentence of this file and of the changed docs was held against the code (`code-reviewer`), and about 20 were corrected.

## Differences from the wave file

1. **Three parts were not in the first plan:** the lock, the list with **Edit** and **Take out**, and the apply that is bound to its preview. The owner asked for the first two while the plan was made.
2. **Built in one branch and one pull request,** not in two parts.
3. **An agent that shows something hidden is refused,** and what a person does later is told in the Apply dialog. The wave file only had the role's own view.
4. **`AgentAuth` is in a file of its own,** `src/server/agentAuth.ts`, not in `auth.ts`.
5. **`search` finds comments and `get_context` has none.** In a hub, a tool that was given no project takes the only one that the agent can use, and lists them when there are more.
6. **Two limits for a draft that an agent makes** (50 open, and the size) were not planned.
7. **Older code became faster,** because the agent's lists run it many times.
8. **"Stop and ask if":** one case came up. Two processes writing one draft could lose a change. The owner chose the short lock file.

## Limits and not verified

### What an agent gets and does

1. **What an agent reads goes to the LLM of its app, with no preview.** The OK stands in its place. The role is no protection against somebody at the computer.
2. **An agent can follow a text that it reads.** That dp marks texts as data is no guarantee. What holds is that an agent changes drafts only.
3. **An agent that sees a hidden part can write what it saw** into a text that everybody sees.
4. **Not offered:** moving a part into another one, changing its kind, flows, decisions, tag groups, ratings, cost, run addresses, sensitivity, links and attached files. When a line goes, the steps of flows along it go too, and only a person can bring them back.
5. **`get_context` shows no flow, no comments and no example data of flows.** `search` finds comments, not the example data.
6. **dp cannot tell whether a call over the network is written.** The plan says so for a new line, and counts a removed one as done when no import is left.
7. **The masking goes by names and shapes.** A value of plain letters or of fewer than 6 characters behind a name such as "Auth token" shows. Some plain words are hidden: "OAuth2.0" as the first word behind such a name, or "Token verification". The free text of a decision and the path of an endpoint are not looked at by name.
8. **The OK belongs to a folder's path.** Another repository cloned to the same path, with the same definition of the role, keeps it.
9. **With sign-in off,** a draft that an agent made has the computer's git name as its author. The mark says that an agent changed it.
10. **The lines for the AI app name Node.js and dp by their place.** An update can move them, and then `dp mcp accept` prints new ones. A message that is no valid request gets no answer, only a line on standard error.

### Who sees what

11. **The rule is strict.** An agent cannot remove a hidden part when its code would come into view by that, or take back a tag that a list names, even one that it set itself.
12. **The Apply dialog also counts what a person showed** in the same draft, because nothing tells the two apart.
13. **An acknowledgement that another program wrote** with other spaces than dp's own is not looked at.
14. **People with a "Cannot see" list do not get the list "What the agent changed".** They see the mark.
15. **Older:** a role with a list that reads an older commit can see a part that got its tag later and is not in the main model any more.

### Taking out and putting back

16. **One change at a time.** Single fields of a change are not taken out: edit them.
17. **The copies are on the computer where the agent worked,** and go with an apply or a discard. An apply that is undone brings the draft back without them.
18. **A flow whose steps a person changed since** does not get its lost steps back.
19. Planned code edits of a draft are not part of its version, so an agent is not refused when a person changed one meanwhile.

### Two programs

20. **A dp that sleeps for more than 30 seconds in the middle of a save** can write over what another one saved. Two computers that share a folder need clocks that agree to within 30 seconds.
21. **A dp that is stopped at the moment it makes the lock** blocks saves for 30 seconds. Each says so, and then it heals. One that is stopped between the two files of a model can leave the style of a removed part until the next save.
22. **Where there can be no lock,** because `.dp` is a link or cannot be written, dp saves as it did before this wave, an agent proposes nothing, and what a stopped dp left in `architecture/drafts/` stays there under a hidden name.
23. **Not under the lock:** comments, the checklist, reference notes, attached files, roles, digests, the answers of the guided import, and `dp commit`, which reads.
24. **While a save waits for the lock,** that dp answers nothing else, for at most 5 seconds. When another process changed the model, the undo history of the first one is gone, as before.

### The page

25. **No details panel under 760 pixels,** which is the app's rule, so the list cannot be shown there. The button says so.
26. **For [Wave 28](wave-28-quality-for-1-0.md)'s accessibility audit:** short notices go after 3 seconds; borders of controls have little contrast (1.72 to 1); "Hide the details panel" drops the focus (older).
27. A click on **Apply…** in the first moment after a draft is opened can show the title "Main model" (older). Nothing about agents is in the bell or in History.

### Older, seen on the way, not changed

28. BMO's prompts still send a tag such as `API key=…`, because the masking there sees only the word "key".
29. The undo history of a very large model takes up to about 450 MB, and with 50 open drafts each is compared again after a save on the main model (0.8 s on a model of 5,000 lines).

**Not tried:** Claude Desktop (left to the owner, MT-DRAFT-840), VS Code, Cursor and Codex CLI; two agents at once on one draft; a network disk; a power loss; Linux by hand; a screen reader; Firefox and Safari.

## Notes for the release entry

- **Added:** your coding agent can use the model. `dp mcp` lets an AI app such as Claude Code ask dp about the design while it writes code, build what a draft plans, and propose changes in a draft. You allow it once for each project with `dp mcp accept`, name the role it works with, and take it back with `dp mcp revoke`. It never changes the main model.
- **Added:** **What the agent changed**: go through an agent's changes in a draft, edit them, take single ones out, or put the draft back to before the agent began.
- **Added:** `dp context --for agent` prints what an agent gets about a part.
- **Added:** four new packages that run with dp: `@modelcontextprotocol/server` with its core package, `zod` and `@opentelemetry/api`, used by `dp mcp` only.
- **Added:** an agent cannot show people what their role hides. When a later change of a person would, the Apply dialog says so.
- **Changed:** an apply is refused when the draft or the main model changed after its preview was shown. The dialog then shows the new state.
- **Changed:** saves, applies and updates of large models are three to six times faster.
- **Fixed:** two dp processes that save in one project at the same time lose no change of each other.
- **Fixed:** opening a diagram for the first time no longer makes a draft count as changed, or conflict with the main model.
- **Fixed:** when dp is stopped while it makes a draft, no half draft shows up.
- **Fixed:** the keyboard focus after an error message is dismissed, and errors in the Apply dialog are read out.

## Questions

**None is open.** The questions of this wave were asked and answered before the build, below. Whether dp's MCP server should also offer resources and prompts is reviewed before 1.0.0 ([release-1.0.0-checklist.md](../release-1.0.0-checklist.md)).

## Questions, options and answers

Copied word for word from the wave file:

> Settled with the owner on 2026-12-28 (PRO-12): the three jobs and their tools; proposals may remove; the role limits the agent and is not protection against the person; one OK per project on this computer; "Use an LLM" off also stops the server; the agent may change the person's drafts; a draft is reviewed as a whole.
>
> Settled with the owner on 2026-12-29, after the design check:
>
> - **Two programs saving one draft can lose a change** (the third "Stop and ask" below was met: dp had no lock between two processes). Options: a short lock file; only looking again before saving; refusing while `dp serve` runs. Answer: the short lock file.
> - **What "Put back" returns to.** Options: before the agent began (one copy for each run); before each single change. Answer, word for word: "Have a put back to before the agent began as recommneded. Also give an easy way to make tweaks to what the agent recommended in the draft".
> - **Trying the AI apps.** Only Claude Code and Claude Desktop are on the owner's computer. Options for Claude Desktop: leave it to the owner; let the wave agent edit its settings. Answer: leave it to the owner. Claude Code is tried on a scratch copy.

## Feedback

