# Wave 25: BMO asks for an LLM and reaches one by key, local runtime, your own agent or a command

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned, from planned_features A2 and A4. BMO is already on by default (the pre-wave change C-2, made right after Wave 23 seals credentials); this wave makes an LLM easy to reach. Ready after Waves 1 and 2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Branch**      | `feat/w25-bmo-own-subscription`, from `main` after Waves 1, 30 and 2 are merged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Size**        | M–L. Split point: 25a (the "Connect an LLM" card, route status, handoff for every task, "copy the one line", test connection, the redaction override and the "not a secret" list); 25b (the paste box and the `command` backend)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Release**     | 0.8.0 (with Waves 1, 30, 2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Depends on**  | Wave 1 (the citation checker must also check a handoff result; **and Wave 1's real-run gate must have passed**), Wave 2 (the deterministic BMO and the "Use an LLM" setting of COD-10, so BMO is useful with no LLM at all), [Wave 23](wave-23-review.md) (sealed credentials and the Test connection call), [Wave 26](wave-26-permissions-and-roles.md) (the `bmo.run` permission per role and the hub permission `bmo.settings`) and [Wave 30](wave-30-bmo-evaluation.md) (the harness, which this wave's real round trip is the first case of). Later waves build on it: [Wave 14a](wave-14-retrieval-local-models.md) (local runtimes and the context window), [Wave 33](wave-33-bmo-in-pieces.md) (numbered parts and turns) |
| **Owner items** | People with an LLM subscription but no API credits must be able to use BMO; dp asks for an LLM when it needs one. Feature L of [../product-vision.md](../product-vision.md). [../planned_features.md](../planned_features.md) A2 and A4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

BMO is on from the start. When a feature needs an LLM and none is connected, dp says "This needs an LLM" and offers four routes to one: an API key, a local runtime, the person's own chat app or agent (a file handoff), or a command dp runs for them. Every BMO task, the chat included, works through the file route. Nothing is ever sent anywhere without a choice and the hash of a preview: the default backend stays `handoff`.

## What exists today [Fact; re-anchor first]

- BMO is on by default and a run without an LLM says "This needs an LLM: connect one" (pre-wave change C-2: `DEFAULT_SETTINGS.enabled`, the refusal text and the tests and docs that assumed "off"). The default backend is `handoff`. `canRun` also refuses when the backend is not `direct` (`src/assistant/settings.ts`), so with default settings the in-app buttons open an explanation instead of running.
- `HANDOFF_TASKS` has three import tasks: `import-level`, `describe-to-model`, `suggest-labels` (`src/assistant/importTasks.ts`). The text tasks (explain, challenge, ask, draft summary, decision from draft) have no handoff route.
- The handoff writes `prompt.md`, `evidence-digest.md`, `schema.json`, `intake.json` and `feedback.json` to `architecture/import/handoff/` and expects `result.json`; a result is refused if its manifest hash does not match the prompt that was shown. The person gives their agent one line, which assumes an agent that can read and write files.
- COD-10 (built by Wave 2) defines `enabled` as "Use an LLM", with a deterministic BMO that answers commands from the model.
- BMO had its own `allowedRoles` list (`settings.ts`), separate from the access rules; Wave 26a replaced it with `bmo.run` (moved once at a writable start).
- `src/assistant/redact.ts` masks secret-looking values in the files that go into a prompt and lists what was masked in the preview.
- Guarantees that exist and must stay: the server builds every prompt and picks every file; a run needs the hash of a preview; the CLI sends nothing without `--yes-send`; secrets are masked; cloud providers are pinned to their hosts; settings are outside git and readable only by the account that runs dp; the handoff backend calls no model.

## Design

**25a**

1. **Ask on use, plus a quiet line.** A button that needs an LLM, with none connected, says "This needs an LLM" and opens a short **Connect an LLM** card listing the routes: an API key (direct; the key is sealed, Wave 23), a local runtime (Wave 14a, listed once built), your own chat app or agent (handoff, with the paste box), a command (25b). No dialog interrupts a start. The home page carries one quiet line, "BMO has no LLM yet: Connect". **Not now** is remembered per machine; **Ask again** lives in the BMO settings. Everything that needs no LLM (Wave 2's commands, search, `dp context`) keeps working. The first-run wizard is a planned feature ([../planned_features.md](../planned_features.md) A14), not this card.
2. **A route status** (`direct`, `handoff`, `command` or `none`) in the BMO status, so the UI says "ready through your own agent" instead of "cannot run".
3. **Handoff for every task, the chat included.** The prompt is written to a file, the person's agent or chat answers, and the answer is read back from `result.json`, checked by the task's validator, Wave 1's citation checker and the hash in the manifest, then shown (a text answer is shown, not stored). For the chat there is **one question per handoff file**: the file holds the question and the earlier turns that belong to it; the paste box checks the reply. Parts of a long prompt and multi-turn sizing come from Wave 33.
4. **Copy the one line.** A button copies the one line the person gives their agent ("Read `architecture/import/handoff/prompt.md` and write `result.json` next to it"), and the Help card has a one-line recipe per common agent.
5. **Test connection on each route** (the status card's Test button, reusing Wave 23's shape). Direct: the provider's lightest free call through the pinned host and a sealed credential. Local runtime: the runtime's model list. Handoff and paste: a built-in check that a result file can be read and that the manifest hash matches. Command: run it with a fixed one-word prompt (25b). It reports works, refused, can't reach or locked, with a plain reason, and never prints a key.
6. **The redaction override and the "not a secret" list.** The preview lists each masked item with its file, line and key name, never the value. The person may choose **"send as it is"** for one masked item or for the whole run; the choice is part of the preview's hash, so what was shown is what goes. A **"not a secret" list per project** (a file path plus a key name, or a value pattern) stops a known false positive from being masked in later runs; it is stored with the project's BMO settings outside git and changed with the hub permission `bmo.settings`. It never applies to the credential store or `.dp/`, and an import file or a decision that holds a secret-looking value is still refused. It applies to the chat and to import runs alike. The code root counts as inside dp.
7. **The preview names its context.** A run's diagram and lens are optional; the preview always says which diagram and which lens it used (or "none"), and, when Wave 19's hiding exists, the role it was built for.
8. **Files outside dp.** The handoff writes `evidence-digest.md` and `prompt.md` from dp's own data. A file outside dp (a `local:` path) goes into a prompt only when the person picks that one file for that one run; it is text only, masked, previewed and hashed.
9. **Permissions.** Running BMO needs `bmo.run`, per role in each project (BMO's own `allowedRoles` list is removed). Changing BMO settings, the command, credentials for BMO and the "not a secret" list needs the hub permission `bmo.settings` (credentials need `credentials`). Read-only mode holds `open` and `bmo.run`.
10. **Demo.** The demo's first screen shows the Connect an LLM card and a canned answer in the tour, so a first-time visitor sees what BMO does without a key.

**25b**

11. **The paste box** (the first half of planned_features A4). One copy button for one block, with the size shown against a limit the person can set (the "chat app limit"; Wave 14a makes it the same number as the model's context window). The prompt asks for the answer in a single fenced block. A paste box checks the reply at once and says exactly what is wrong (cut off, wrapped in prose, not valid JSON, wrong hash), so the person can paste that message back to the chat. dp remembers which chat app the person uses (a local preference), so the instructions match it.
12. **The `command` backend**, added after the real round trip below has proven the file route. dp runs the person's own agent command-line tool. The command is a configured **argv list, with no shell**, set with `bmo.settings` and stored outside git. The prompt goes in on standard input, the answer comes from standard output or a result file, under a timeout, and only after the preview's hash is accepted. It is **never built from model text** (no model, code or user text is ever part of argv), the process gets **no secrets in its environment** (a cleaned environment), and its **output is capped**. The preview shows the command and the hash covers it. Whether a vendor's terms allow driving a subscription from another program is the person's question [Training, not verified]; dp does not read or touch the subscription or account in any way.

Splitting a long prompt into numbered parts and keeping a multi-reply interview going belong to Wave 33 (and Waves 15 and 20 on top of it).

## Determinism

The route status, the hash check, the validators, the citation check and the masking list are computed. Everything the person's agent writes is **proposed** and labelled as before. Add rows to `docs/determinism.md`.

## Decided

- Text answers that arrive by file are shown, not stored: one rule for every route.
- Because BMO is on from the start, features that need no LLM work without one; the LLM is asked for only when a feature needs it.
- `dp context` is how an agent reads the project; there is no MCP server in 1.0.0.

## Stop and ask if

- A route would send anything without a hash-checked preview.
- A text task cannot be given a validator (it must not have a handoff route without one).
- Wave 2 has changed the setting's name or meaning from COD-10.
- The command backend would have to build any part of argv, the environment or the working directory from model, code or user text. Do not ship it that way.
- A "not a secret" entry would have to apply to the credential store or `.dp/`. It never does.

## Steps and agents

| Step | Agent                                                     | Work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Explore · Haiku                                           | Re-anchor `settings.ts`, `importTasks.ts`, `handoffBackend.ts`, `redact.ts`, `canRun`; list the tests and docs that assume the old state                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2    | general-purpose · Opus                                    | Route status, handoff for every task with the citation check, the override and the "not a secret" list (trust boundary)                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 3    | general-purpose · Sonnet                                  | The Connect card, home line, "copy the one line", Test buttons, UI strings and states, `BmoSheet`, CLI text, the paste box (25b)                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 4    | general-purpose · Sonnet (a different agent from 2 and 3) | Tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 5    | the wave agent, with the owner                            | **One real handoff round trip before 25b is built**: write a text-task prompt and an import-task prompt, give them to a real chat app or agent the owner uses, paste the reply into the box, and check that the answer is accepted or refused for the right reason. Wave 1's real run proves the contract on one route; the paste route is a different way for text to arrive (wrapped in prose, cut off, pasted with fences). Run it through Wave 30's harness as its first case. Write what the chat app did wrong, if anything, into the review file and into the paste box's error messages |
| 6    | general-purpose · Opus                                    | 25b: the `command` backend (security-sensitive)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 7    | the wave agent                                            | `/code-review` (high) and `/security-review`; fix findings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Required in this wave

- New non-GET routes get `ROUTE_RULES` entries: `bmo.run` to run, `bmo.settings` to change settings, the command or the "not a secret" list.
- Works in a hub with per-project permissions and with `--read-only`.
- Nothing is sent without the hash of a preview; nothing is stored from a text answer.
- Output is byte-stable; new UI is keyboard reachable.
- Static export: BMO runs stay out by default.

## Tests

- With defaults, status reports `handoff` ready and the UI says so; with a key and `direct`, status reports `direct`; with no route a BMO button says "This needs an LLM" and opens the card.
- "Not now" is remembered on this machine; the home line shows until a route exists.
- Each task (the chat included) has a handoff round trip: write prompt, read a valid `result.json`, show; a wrong hash is refused; a forged cite is held back; a chat's file holds one question and its earlier turns.
- The paste box names each failure (cut off, prose-wrapped, invalid JSON, wrong hash).
- Test connection answers works, refused, can't reach and locked per route, and never prints a key.
- The override: the choice is in the hash (a changed choice changes the hash); the list shows file, line and key name, never the value; the "not a secret" list never applies to the credential store or `.dp/`; an import file or decision holding a secret is still refused.
- The preview names the diagram and the lens (or "none").
- The command backend, with a fake command: argv is used with no shell; nothing from the model, code or user text reaches argv or the environment; the environment holds no secret; the output is capped; the timeout holds; the run is refused unless the preview's hash was accepted; the preview shows the command.
- No request leaves the machine in the default state.

## Docs

- **Decision entries:** edit COD-08 (routes, the command backend, the override, the permissions), COD-09 (diagram and lens optional, the chat by handoff) and COD-10 ("Use an LLM", asked on use) and PRO-01 where it mentions BMO. State the current rule only. **README**, **CLAUDE.md**, **demo/README.md**, **manual-test-plan**, **CONTRIBUTING** (what dp may run: the command backend), **planned_features.md** A2 and A4: mark built. `docs/determinism.md` rows.

## Out of scope

- Splitting a long prompt into parts and multi-turn conversations (Wave 33).
- A first-run wizard (planned feature A14).
- Sending anything without a choice; a default `direct` backend.
- Reading the person's subscription or account in any way.
- An MCP server.

## Start prompt

```
Run Wave 25 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-25-bmo-own-subscription.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
