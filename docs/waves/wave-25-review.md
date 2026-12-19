# Wave 25 review: BMO asks for an LLM and reaches one

|                   |                                                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 25, BMO asks for an LLM and reaches one by key, local runtime, your own agent or a command (25a: the Connect card, route status, handoff for every task, masking choices; 25b: the paste box, the command backend) |
| **Release**       | 0.8.0 (with Waves 1, 30, 2)                                                                                                                                                                      |
| **Branch**        | 25a: `feat/w25a-bmo-own-subscription`; 25b: `feat/w25b-bmo-own-subscription`                                                                                                                     |
| **Merge**         | 25a: PR #33, merge commit `4203aa8`, 2026-12-19 (commits `36976d0` to `bd279e1`). 25b: PR #34, merge commit `1588830`, 2026-12-19 (commits `9898ea8` to the close)                                                                                          |
| **Size**          | planned M–L; built L (from `8aa1dc8` to the head of 25b: 77 source, test and doc files changed outside the built UI and demo, about 7,750 lines added, about 3,200 of them tests)                  |
| **Real runs**     | Yes: two blind handoff answers pasted through the paste route, one evaluation case through the handoff, Ollama gemma3:1b direct and as a command (see "How it was checked")                       |

Both parts were built in one session. 25a was merged before 25b started, as the wave's part rule asks.

## What was built

### 25a: BMO reaches an LLM through your own agent or chat app

- **Route status** (COD-08). `GET /api/bmo` carries `route` (`direct`, `handoff`, `command`, `none`) and `routeReady`; `routeFor` in `src/assistant/settings.ts`. `dp bmo status` prints `route:`. With the defaults the route is `handoff` and ready: "Ready through your own agent or chat app".
- **Handoff for every task that is not an import, the chat included** (COD-08, COD-09). Folder `architecture/import/handoff/bmo/` (`bmoHandoffDir`, `openBmoHandoffDir` in `src/assistant/handoffBackend.ts`): inside the import handoff folder, so the existing `.gitignore` line covers it, but apart from it, so neither removes the other's files. Every folder on the way is checked with `lstat` and a link is refused; the files are written with mode 0600. Routes: `POST /api/bmo/preview` with `"route": "handoff"`, `POST /api/bmo/handoff` (the preview's hash is required) and `POST /api/bmo/handoff/result` (reads `result.json`, or a pasted `reply`), all `bmo.run`. The answer goes through the task's validator, the citation check and the manifest hash, exactly as a direct answer; a text answer is shown, not stored. A read-only server refuses the preview and the write and allows the result. CLI: with the handoff backend `dp bmo run TASK --yes-send` writes the files and prints the one line; `--read-result` reads and checks the answer; `--question` for `ask` and `help`. The handoff text names the new folder, so the text templates are `@4`, `help@2` and `decision-from-draft@2`; the import templates and `PROMPT_VERSION` 2.1.0 are unchanged.
- **The Connect an LLM card and the home line.** `ui/src/common/ConnectLlm.tsx`: an API key, a local runtime (Ollama), your own agent or chat app, a command. The home page line "BMO has no LLM yet: Connect" with "Not now"; both show until a route is chosen on this machine (`dp.bmoConnect` in localStorage, `ui/src/common/bmoConnect.ts`); "Ask again" in the BMO settings clears it. The handoff steps in the sheet and the chat: `ui/src/common/BmoHandoff.tsx`.
- **Masked values in the preview** (COD-03). `redactText` also returns each item's line, key name and kind, never the value; the preview lists `masked`, `sentAsIs` and `notMasked` by file or pack item. "Send as it is" (`sendAsIs`: one item, several, or `"all"`) is covered by the confirm hash. The per-project "not a secret" list (`src/assistant/notSecret.ts`, `<project>/.dp/bmo-not-secret.json`, mode 0600): entries `{path, key}` or a key-name `{pattern}` with `*`, never a value; `GET /api/bmo/not-secret`, `PUT` with `bmo.settings`. It never applies to `.dp/`, the credential store, hidden paths or deny-listed names; an import file or decision holding a secret is still refused.
- **Test per route.** `POST /api/bmo/test` (`bmo.settings`, also at hub level): direct is the provider's model list; handoff checks the folders, writes and removes a probe file and compares the result and the manifest (by file age, approximate). On the credentials page in a hub, a project picker chooses the project for the list and the handoff Test.
- **The preview names its context:** "Diagram: … · Lens: …", or "none".
- **Demo:** `demo/bmo-example/` (an Explain prompt for Session Cache and a cited reply, written by `scripts/make-demo-bmo.ts` so the hash always matches; guarded by `tests/unit/demo-bmo-example.test.ts`) and the tour section "BMO without a key" in `demo/README.md`.

### 25b: the paste box and the command backend

- **The paste box** (COD-09). `src/assistant/pasteCheck.ts` reads a pasted reply before the validator and names what is wrong: cut off (an open fence, open brackets, an unterminated string), no JSON in the reply, not valid JSON (line and column in the reply), several blocks, a list instead of one object, empty, too large. Text around one valid block is accepted with the note "dp read the JSON inside your reply and ignored the text around it." Each failure ends with a sentence to paste back to the chat app. A reply written for another prompt answers 409. The prompt file asks a chat app for one fenced `json` block (in the file's wrapper, outside the hash, so no template version changed). `ui/src/common/PasteBox.tsx`: the prompt's size against a chat app limit (`dp.bmoChatLimit`) and the kind of chat app (`dp.bmoChatApp`: a coding agent or a chat app) remembered in this browser; one submit at a time. The Import page's paste uses the same check.
- **The command backend** (COD-08). `src/assistant/commandBackend.ts`; backend `command`, settings `command: {argv, timeoutSeconds}` (1 to 32 arguments, no NUL or line break, `argv[0]` a bare name or an absolute path, 5 to 1800 s). Set with `bmo.settings` from the CLI (`dp bmo set --backend command --command-arg … --command-timeout N`, `--clear-command`) or the BMO settings page. dp spawns it with no shell, in the project's BMO handoff folder, with an environment allow-list (PATH, HOME, USER, LOGNAME, LANG, LC_ALL, LC_CTYPE, TMPDIR, TERM; never `DP_SECRET_KEY` or a name with KEY, TOKEN, SECRET, PASS or CRED); the handoff prompt goes on standard input; the answer is `result.json` when the program wrote one, else standard output through the paste check. Standard output is capped at the answer limit and error output at 64 KiB; the run ends when the program exits; the timeout, the cap, a cancel, Ctrl+C or dp's own exit kill the program's process group; one command run at a time per project (409 otherwise). The preview shows the command and the hash covers it. HTTP answers never carry the program's output; only the CLI prints its first error line, masked. A read-only server refuses the command route; import tasks and `dp bmo eval` refuse it. The settings page says: "Anyone who can change BMO settings can make dp run this program on the machine dp runs on."
- **A command runs only once accepted on this machine** (security review, owner's answer below). `src/assistant/commandAccept.ts`: a record outside every project (`bmo-commands-accepted.json` in the credentials key folder: `$XDG_CONFIG_HOME/dp/` or `~/.config/dp/`, mode 0600), keyed by the real path of the settings folder, holding a hash of the argv and timeout. A command whose record is missing (one that came in a cloned or copied folder) counts as not set: route `none`, "This command was not set on this machine. Check it and accept it in the BMO settings, or run dp bmo set --accept-command." Saving arguments typed on this machine accepts them; `POST /api/bmo/command/accept {hash}` (`bmo.settings`, the hash the status showed) and `dp bmo set --accept-command` accept a command after it has been shown.

Decision entries edited: COD-03, COD-08, COD-09, COD-10, COD-14 (template versions). Rows added to `docs/determinism.md`, `docs/manual-test-plan.md` (MT-DRAFT-325 to 342), `docs/planned_features.md` A2 (built) and A4 (built, apart from Wave 33's parts), the security model in `docs/CONTRIBUTING.md`, `README.md` and `.claude/CLAUDE.md`.

## How it was checked

- **Commands:** `npm run ci` (typecheck, lint, format, vitest, the test list, the UI build check, browser tests, the demo check, the package check) passed on 25a after its review fixes (208 s) and on 25b before and after the security fix. `npm run surface:check` matches; `npm run dp -- bmo eval --canned` scores all 118 answers in 20 cases as their kind says.
- **Tests added:** unit, from 2,005 to 2,146: `bmo-handoff-text`, `bmo-handoff-roundtrip`, `bmo-masking`, `bmo-masking-builds`, `demo-bmo-example`, `bmo-paste-check`, `bmo-command`, `bmo-command-security`, `bmo-command-accept`; browser: `tests/browser/bmo-connect.spec.ts` and additions to `bmo.spec.ts`. Tests name permissions, never roles. The test for "no request leaves the machine in the default state" stubs `fetch` (and `spawn`) to throw.
- **Real round trip** (scratch `dp init --demo` copies; owner's answer: the session runs it):
  - Explain API Application by handoff: a fresh agent acting as a chat app read only `prompt.md` and replied with one fenced `json` block; pasted as it came to `POST /api/bmo/handoff/result`: 12 of 12 statements cited, none held back. The same reply cut in half: 422 cut-off ("ends at line 44 with an opening fence and no closing fence"); wrapped in prose: accepted with the note; text only: 422; after the folder was rewritten for another element: 409 "The answer was written for another prompt: write the files again."
  - Import C1 by handoff (a 40.8 KB prompt after `dp scan`): a fresh agent as a chat app answered in one block; pasted to `POST /api/import/handoff/result`: draft `import-c1` with 4 systems, 5 relationships and 14 checklist questions. The text handoffs written meanwhile did not disturb the import handoff.
  - The harness case: `dp bmo eval --task explain --case fraud-check-client --preview`, a fresh agent as a file-writing coding agent, then `--yes-send`: complete, facts 3/3, unknowns 0/1 (missed `fraud-url`), 16 cites ok, 0 forged.
  - Ollama gemma3:1b direct: answered in 2.8 s; 0 of 2 statements cited, both held back as bad cites.
  - Ollama as a command (`/usr/local/bin/ollama run gemma3:1b`): the program read the prompt on standard input and answered on standard output in about 15 s; the answer was JSON of the wrong shape and the validator refused it by name. The pipeline works with a real program; a 1B model cannot follow the schema.
  - What the chat app did wrong: nothing in format; both blind replies kept to one block, so no paste-box message needed changing. One thing found: a person pasting by hand through the API must send the same selectors as the preview, lens included (the route answered "Say which lens the answer is for"); the UI always does.
- **`/code-review` (high), 25a:** 4 important, 3 nits, all fixed: the masking state of one build leaked into the next (one plan built twice could differ; now each build starts from the plan's saved state); a value let through at one place went out unlisted at its other places (now every place is listed); "Use my own agent" did nothing with direct chosen but not ready; the chat kept a "send as it is" choice into the next question; handoff files now 0600; the handoff Test never answers 500; the surface reason (here).
- **`/code-review` (high), 25b:** 5 important, 5 nits, all fixed: a program leaving a helper holding its pipes was reported as a timeout (now settles on exit); the program could outlive dp after Ctrl+C (now killed with dp); the settings page could fail to save with no message; a double paste could submit one answer twice (two decisions or drafts); the paste check cut a list to its first object and missed an object after a line starting with `{`; the empty box's copy-back text; positions counted from the block; the Import paste named the task "import" and dropped the note; `dp bmo status` showed leftover provider lines with a command.
- **`/security-review`, 25a:** no findings. **25b:** one Medium finding: in a single project a cloned folder could carry `.dp/bmo.json` with a command, and `dp bmo run --yes-send` would run it in the same call. Fixed by the accept step above (owner's choice); the fix was checked again by the reviewer.
- **By hand:** the round trips above through the routes and the CLI. The UI flows ran in the browser tests; no walk-through by a person.

## Differences from the wave file

- Item 8 (a file outside dp picked for one run) stays in Wave 16, as COD-03 says (owner's answer). The handoff files hold only dp's own data.
- Item 10 (the demo): one example reply in `demo/bmo-example/` instead of a canned answer on the first screen (owner's answer); the Connect card is on the first screen through the home line.
- The "not a secret" list holds key names only (a file and key, or a key-name pattern), never a value pattern, so nobody types a secret to say it is not one. Items with no key name (tokens, private keys) can still be sent as they are for one run.
- `POST /api/import/handoff` applies the list but takes no "send as it is": it has no hash-confirmed preview.
- `--yes-send` stays a plain flag (not `--yes-send HASH`): the preview and the check happen in the same process, as for a direct run.
- The pasted reply is the field `reply` (`text` is already the question of `ask` and `help`).
- The command backend: the answer is `result.json` first, else standard output (an agent that writes the file usually prints a sentence too); dp rewrites the handoff folder before each run; import tasks and the evaluation refuse it.
- Added after the security review: the accept step on this machine. The owner's earlier answer (the command may be set from the CLI and the web UI by `bmo.settings`) holds.
- Added: one command run at a time per project; HTTP answers carry no program output.

## Limits and not verified

- A value let through once goes out at every place in the prompt that holds the same value; each place is listed.
- The handoff Test's "written for another prompt" check compares file ages (`result.json` carries no hash of its own): approximate.
- Masking misses a password written mid-line as `password=…` in a program's error output; that line is printed only by the CLI, on the person's own terminal (COD-03 names the masking limit).
- The command's acceptance is per folder path: a project moved or copied on the same machine needs a new accept. `.dp/roles-accepted.json` can also arrive in a cloned folder (before this wave; not changed here).
- Not run: a real coding agent program other than Ollama through the command backend; a real chat app in a browser (the chat app was a fresh agent answering blind); the Claude API and OpenAI API routes (unchanged); Windows (not supported).
- The home line's browser test skips on a single-project server (there is no home page there); it runs on a hub.
- `demo/bmo-eval/help-corpus.json` still quotes the decisions file with the old link to this wave's file: the corpus is frozen on purpose and refreshed only by `scripts/make-help-corpus.ts`.
- Manual-test rows to run by hand: MT-DRAFT-325 to 342.

## Notes for the release entry

- Added: BMO works without an API key: every task, the chat included, can go through your own coding agent or chat app. dp writes the prompt to `architecture/import/handoff/bmo/`, reads the answer back from `result.json` or a pasted reply, and checks it with the same validator, citation check and hash as a direct run.
- Added: a "Connect an LLM" card when a feature needs an LLM, and a quiet home-page line "BMO has no LLM yet: Connect"; "Not now" and your choice are kept on this machine.
- Added: the BMO status says how BMO reaches an LLM (`route`: direct, handoff, command or none); a Test button per route.
- Added: the paste box names what is wrong with a reply (cut off, no JSON, invalid JSON with its line and column, several blocks) and gives a sentence to paste back to the chat app; the prompt's size against a chat app limit you set.
- Added: the command backend: dp runs your own agent program from a list of arguments, with no shell, a cleaned environment, capped output and a timeout; set from `dp bmo set --backend command --command-arg …` or the BMO settings; a command runs only once it was accepted on this machine.
- Added: the preview lists each hidden value by file, line and key name (never the value); "send as it is" for one value or the whole run, covered by the hash; a per-project "not a secret" list of key names.
- Added: `dp bmo run --read-result`, `--question`; `dp bmo set --command-arg`, `--command-timeout`, `--clear-command`, `--accept-command`.
- Added: routes `POST /api/bmo/handoff`, `POST /api/bmo/handoff/result`, `GET`/`PUT /api/bmo/not-secret`, `POST /api/bmo/test`, `POST /api/bmo/command/accept`.
- Added: the demo's `demo/bmo-example/` and the tour section "BMO without a key".
- Changed: BMO's text templates are `@4`, `help@2` and `decision-from-draft@2` (the handoff text names the new folder).

**Public surface** (`tests/fixtures/surface.json`): the routes and flags above, and `command` as a `--backend` choice. They are this wave's features (the reason the snapshot changed).

## Questions

None open.

## Feedback

## Questions, options and answers

The wave file had no section of this name. The owner's answers given while the wave ran, with the options offered:

### When do the home line and the Connect card show? (2026-12-19)

With the defaults the handoff route always works, so "no LLM yet" needed a meaning. Options: (1) until a route is chosen on this machine: picking "my own agent or chat app" in the card is a choice kept in the browser, as is a direct or command backend being set; "Not now" hides the line (recommended); (2) handoff counts as connected: nothing asks by default; the line shows only when no route works; (3) a server-side "route chosen" flag in `.dp/bmo.json`, the same for everyone on the project.

**Answer:** (1), until a route is chosen on this machine.

### Where may the command be set? (2026-12-19)

Options: (1) the CLI only, by the account that runs dp; the UI shows it read-only (recommended); (2) the CLI and the web UI, by anyone holding `bmo.settings`, as the wave file says; in a shared hub that is running a program on the server for that permission.

**Answer:** (2), the CLI and the web UI. The security model says plainly that `bmo.settings` lets a person make dp run a program on the machine dp runs on.

### How should the real round trip run? (2026-12-19)

Options: (1) the session runs it on a scratch demo copy: a fresh agent that sees only `prompt.md` answers blind and its raw reply is pasted into the paste box, plus the Ollama gemma3:1b run; the owner reviews (recommended); (2) the session stops and the owner pastes the prompts into their own chat app; (3) both.

**Answer:** (1), the session runs it and the owner reviews.

### Items 8 and 10 (2026-12-19)

Item 8 (a file outside dp picked for one run) is marked "Not built (Wave 16)" in COD-03; item 10's canned answer needs a reply whose hash matches the demo prompt. Options: (1) item 8 stays in Wave 16; item 10 as one shipped example reply regenerated by make-demo (recommended); (2) build both here; (3) drop both.

**Answer:** (1).

### A command that came in a cloned folder (2026-12-19, from the 25b security review)

A cloned repository can commit `.dp/bmo.json` with a command, so dp (in a single project) would run a program nobody on this machine set; `dp bmo run --yes-send` printed and ran it in one call. Options: (1) accept on this machine: a record of the command's hash outside every project, made when a command is saved here or accepted after being shown; an unaccepted command counts as not set (recommended); (2) refuse the command backend when `.dp/bmo.json` is tracked by git or not mode 0600 owned by the current user (a zip or rsync copy still slips through); (3) as (1), and also move the accepted-roles record to the same machine-level store in this wave.

**Answer:** (1), accept on this machine.
