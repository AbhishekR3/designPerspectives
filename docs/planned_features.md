# Planned features

Features that are being thought through seriously and are meant to be built, but have no release version. Each entry says what exists today, what is missing and what is still open, so that someone new can pick one up. Loose ideas with no clear scope are not here. Anything with a release target is in a wave, not here: scheduling (which release or wave builds what) is in [waves/README.md](waves/README.md), together with the work that no feature entry covers. For what dp is for and what 1.0.0 contains see [product-vision.md](product-vision.md).

Status: **draft.** Planned features have no release version; an entry moves to a wave when it gets a release target. Nothing in this file is decided or built unless an entry says so.

## How to help

1. Pick an entry, or open an issue to propose one. For anything larger than a small fix, agree the approach first ([CONTRIBUTING.md](CONTRIBUTING.md)).
2. Read [decisions.md](decisions.md) for the decisions named in **Technical Notes** before you change a design choice. A change that makes a new choice adds a decision at the end of its topic in that file.
3. Read the map of the source in [.claude/CLAUDE.md](../.claude/CLAUDE.md) (the architecture section) and the overview in [architecture.md](architecture.md) (a draft).
4. Branch from `main`. Run the checks listed in CONTRIBUTING before you send the change.

## The format of an entry

Each feature has a heading `# [Feature Code] - [Feature Code Title]`, then one section `## [Feature Code] - [XX]` with these parts, in this order. Keep facts apart from interpretation: say where a fact comes from (a file, a decision number), and mark a proposal as a proposal.

| Part                           | What it holds                                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**                     | `Proposed`, `Accepted`, `Development`, `Testing` or `Completed`                                                                         |
| **Feature Information**        | What the feature is, in plain words                                                                                                     |
| **Feature Value to this tool** | The problem it solves and for whom                                                                                                      |
| **Current Implementation**     | To what extent the current codebase can be leveraged for this feature, and what is missing (facts, each with a file or decision number) |
| **Proposal**                   | A high-level rundown of how to implement it and how to validate it                                                                      |
| **Technical Notes**            | Files, trade-offs, open technical questions, size (S: days or less, M: about a week, L: more) and decision numbers                      |
| **Non-Technical Notes**        | Scope, wording, documents to change, open questions (cited by id from open_questions.md)                                                |

## Topics

Entries and ideas share topics, the topic codes of [decisions.md](decisions.md). The private ideas list (`local/ideas.md`, not in git) is grouped the same way.

| Topic                                   | Subtopic                           | Entries                        |
| --------------------------------------- | ---------------------------------- | ------------------------------ |
| PRO - Project, releases and sharing     | Sharing                            | A9, A26, A47                   |
| PRO - Project, releases and sharing     | Scope beyond software architecture | A19                            |
| PRO - Project, releases and sharing     | How dp is delivered                | A21, A33                       |
| MOD - Model and diagrams                | Model structure                    | A10, A38, A39, A42, A44        |
| MOD - Model and diagrams                | Look of a diagram                  | A50                            |
| CAN - Canvas, editing and layout        | Colour and overlays                | A23 (built, Wave 32b)          |
| SEC - Security, sign-in and permissions | Sign-in and permissions            | A5 (built, Wave 26), A6, A43   |
| SEC - Security, sign-in and permissions | Secrets                            | A7 (built, Wave 23)            |
| REC - Collaboration and records         | Comments                           | A12, A13                       |
| REC - Collaboration and records         | Decisions                          | A25                            |
| REC - Collaboration and records         | Working together                   | A6 (A17 merged)                |
| REC - Collaboration and records         | Attachments                        | A34, A36                       |
| HUB - Hub, home and catalog             | Projects                           | A3, A14                        |
| HUB - Hub, home and catalog             | Scale and records                  | A18, A27                       |
| HUB - Hub, home and catalog             | Search                             | A49                            |
| COD - Code import, code reading and BMO | BMO                                | A2, A4, A29, A31, A46          |
| COD - Code import, code reading and BMO | Code reading                       | A11, A28, A30, A41             |
| COD - Code import, code reading and BMO | Import                             | A20, A37, A45                  |
| RUN - Runtime and System Testing        | System Testing                     | A15, A22, A24 (A8 is obsolete) |
| RUN - Runtime and System Testing        | Observed behaviour                 | A16, A32, A40                  |
| DRF - Drafts, compare and history       | Code files                         | A35                            |
| DRF - Drafts, compare and history       | Drafts                             | A48                            |

---

# A1 - Live connections to other tools

## A1 - 01

- Status: Moved to the ideas list (not planned)
- Feature Information: Findings, tickets and cloud inventory live in other tools; showing their live state on the architecture is an idea, not a planned feature.
- Non-Technical Notes: In 1.0.0 the only connected services are LLM providers (BMO) and git hosting. Linked work is not part of 1.0.0. This number is kept so that other entries keep their ids.

---

# A2 - BMO on by default, with handoff for all tasks

## A2 - 01

- Status: Built (Wave 25a and Wave 25b). Nothing is left to do here.
- Feature Information: BMO, the assistant, is on from the start, with `handoff` as the default backend, so that nothing is sent without a connected LLM and a previewed hash. dp asks for an LLM only when a feature that needs one is used, and shows a quiet line on the home page ("BMO has no LLM yet: Connect"); there is no dialog, and "Not now" is remembered per machine. Every task, text tasks and chat included, can run through the person's own agent or chat: dp writes the prompt to a file (one question per file, earlier turns included), the agent answers, and dp reads the answer back, checks it and shows it. A status says which route is ready (`direct`, `handoff` or `none`). The setting is relabelled "Use an LLM" (COD-10).
- Feature Value to this tool: BMO is a fundamental part of dp, so it should work from the first run. People who have an LLM subscription but no API credits can use it.
- Current Implementation: Built in Wave 25a and Wave 25b.
  - `DEFAULT_SETTINGS.enabled` is `true` and the default backend is `handoff` (`src/assistant/settings.ts`). A run with no LLM connected is refused with "This needs an LLM: connect one".
  - Route status: `GET /api/bmo` answers `route` (`direct`, `handoff` or `none`) and `routeReady`; `dp bmo status` prints `route:`.
  - Asking: a quiet home-page line "BMO has no LLM yet: Connect" and a "Connect an LLM" card (`ui/src/common/ConnectLlm.tsx`); both show until a route is chosen on this machine. "Not now" and the choice "my own agent or chat app" are kept in this browser (`dp.bmoConnect`, `ui/src/common/bmoConnect.ts`); saving a ready route, "Ask again" in the BMO settings or "Use it instead" beside a connected LLM ends that choice, and "Use my own agent or chat app" makes it again.
  - Handoff for every task that is not an import, the chat included: the folder is `architecture/import/handoff/bmo/` (git-ignored); the routes are `POST /api/bmo/preview` with `route: "handoff"`, `POST /api/bmo/handoff` and `POST /api/bmo/handoff/result` (optional `reply`), all `bmo.run` (`src/server/routes/bmo.ts`, `src/assistant/handoffBackend.ts`; the steps are `ui/src/common/BmoHandoff.tsx`). The answer is checked as a direct one is. The CLI: `dp bmo run` with the handoff backend, `--yes-send`, `--read-result`, `--question`. The text templates are `@4`, `help@2` and `decision-from-draft@2`.
  - Masked values: the preview lists them and the person may send them as they are; the "not a secret" list is `.dp/bmo-not-secret.json` (COD-03). Test per route: `POST /api/bmo/test`.
  - Demo: `demo/bmo-example/` holds prompts with replies to try: an explanation, a review and a talk in two rounds (`scripts/make-demo-bmo.ts`).
  - The setting is labelled "Use an LLM" (COD-10).
  - Built in Wave 25b: the backend `command` (`src/assistant/commandBackend.ts`, settings `command: {argv, timeoutSeconds}` in `src/assistant/settings.ts`) and the paste box (`src/assistant/pasteCheck.ts`, `ui/src/common/PasteBox.tsx`); see A4 and COD-08. No new route: the existing BMO routes take the command route (`POST /api/bmo/test` accepts `route: "command"`).
- Proposal: [interpretation]
  1. Route status and ask on use: built (Wave 25a).
  2. Handoff for the text tasks and chat: built (Wave 25a); the prompt goes to a file, the person's own agent answers, and the answer is read back, checked by the task's validator and the hash in the manifest, and shown (a text answer is shown, not stored). A "copy the one line" button gives the agent its instruction. The paste box (built, Wave 25b): a pasted reply is checked at once and the failure is named (A4). The `command` backend (built, Wave 25b): dp runs the person's own agent program from a list of arguments (no shell, never built from model text), set by a person with the `bmo.settings` permission, from `dp bmo set --backend command --command-arg ARG --command-timeout N` or the BMO settings page; the safeguards are in COD-08 and the security model in [CONTRIBUTING.md](CONTRIBUTING.md#security-model).
  3. The setting label "Use an LLM" (COD-10): built.

  Validate with the unit and browser tests updated to the new default, plus one real handoff round trip.

- Technical Notes:
  - Size: M to L.
  - Links: PRO-01, COD-02, COD-03, COD-08, COD-09, COD-10, COD-11.
  - Trade-offs: a subscription user with no API credits gets a working BMO. A "ready" label for a route that needs a copy-and-paste step may mislead. Text answers through a file are slower than a direct call.
- Non-Technical Notes: See A4 for the second half of the subscription work. An MCP server is built (`dp mcp`, PRO-12, [Wave 36](waves/wave-36-review.md)): there the person's own agent asks dp, and dp calls no LLM.

---

# A3 - Removing a project from a hub

## A3 - 01

- Status: Built in [Wave 24](waves/wave-24-review.md). Remove from the hub, plus an optional, separately confirmed step that also deletes the files.
- Feature Information: A Remove action on the home-page project cards. Two confirmations: "Remove from this hub", then, separately, "also delete the files", which names the folder. Behind it, `Hub.removeProject(id, {deleteFolder})` and `DELETE /api/hub/projects/:id` for architects.
- Feature Value to this tool: A new hub includes the demo project (HUB-05). A person must be able to remove it, or any other project, without editing `hub.json` by hand.
- Current Implementation: Built in Wave 24.
  - A Remove button on each project card on the home page (not the shared catalog), also in list view, for people with the hub permission `hub.admin`. Step 1, "Remove from this hub", takes the project out of `hub.json`; its files stay, and its app and System Testing session are closed. Step 2, "also delete the files", is a separate confirmation that lists every path first.
  - `Hub.removalPlan` and `Hub.removeProject` in `src/server/hub.ts`; the delete rules in `src/core/projectRemoval.ts`; routes `GET /api/hub/projects/:id/removal` and `DELETE /api/hub/projects/:id` (rules and refusals in HUB-05). Only a project entry with `"madeByDp": true` in `hub.json` can have its whole folder deleted.
  - A removed demo can be added again from New project ("Demo bank"). A project removed with its files kept is added back by adopting its folder.
  - Left as they are: the project's role assignments in the users file and its entries in `.dp/bmo.json` (harmless; picked up again if the ID is added again).
- Proposal: [interpretation] Built as proposed, with these differences: the removal is `Hub.removeProject(id, {deleteFiles, expected})`; the routes are in `src/server/hub.ts`, not `src/server/auth.ts`; the dialog is `ui/src/pages/RemoveProjectDialog.tsx`, not part of `HomePage.tsx`; the delete guard is the "made by dp" flag and the exact-path check in HUB-05.
- Technical Notes:
  - Size: M.
  - Links: HUB-01, HUB-04, HUB-05, HUB-07. HUB-05 states the built rules.
  - Trade-offs: unlisting is safe and reversible; deleting files is not, so it is a separate step. Leaving the users file and `.dp/bmo.json` entries alone was chosen over cleaning them (less code, no effect on the project's files).
  - Tests: `tests/unit/project-removal.test.ts`, `tests/unit/hub.test.ts`.
- Non-Technical Notes: Whether a single-project server should offer the demo from its home page is still open; it is a separate change.

---

# A4 - Using an LLM subscription (copying between dp and a chat app)

## A4 - 01

- Status: Partly built. The copy button (one line for the agent, Wave 25a), the paste box, the single-block prompt, the size against a chat app limit and the remembered chat app (Wave 25b) are built. The numbered parts are built (Wave 33: chat questions, imports of C2 and C3, label suggestions). An import prompt for an app that opens no files, with everything in its one text, is built in the guided import (Wave 15b). Not built: the smaller import for chat-only users, which has no wave.
- Feature Information: Make it comfortable to use a paid LLM app (the Claude or OpenAI app or web page) as the model behind dp, with the person as the go-between and the text moved back and forth with as little effort as possible. Parts: one copy button for one block with the size shown against a limit the person can set; a prompt that asks for the answer in a single fenced block; a large prompt split into numbered parts that each fit; a paste box that checks the reply at once and says exactly what is wrong, so the person can paste that message back to the chat; dp remembers the chat app the person uses so the instructions match it; a smaller import for chat-only users (paste the digest, get the import file back in one reply). The limit shown against the copy button is the context window of the model (a typed value wins, else a local runtime reports it, else a short shipped table, else "limit not set").
- Feature Value to this tool: Many people pay for an LLM app but not for API credits. They can use their own subscription with dp.
- Current Implementation: The file route works for agents that can read and write files, for every task, the chat included (Wave 25a). Built in Wave 25b for chat apps that cannot read files:
  - The paste box (`src/assistant/pasteCheck.ts` `checkPaste`, `ui/src/common/PasteBox.tsx`, used by the handoff steps and the Import page) names what is wrong with a reply: cut off, wrapped in prose (no JSON found), not valid JSON (line and column), several blocks, empty or too large. Prose around one valid block is accepted with a note. A result written for another prompt (the folder was rewritten) answers 409. Every failure gives a message to paste back to the chat app. The `prompt.md` wrapper asks a chat app for one fenced `json` block; the wrapper is not in the hash, so no template version changed.
  - The chat app limit (`dp.bmoChatLimit`) and the remembered kind of chat app, a coding agent or a chat app (`dp.bmoChatApp`), are kept in this browser; the size of the copy block is shown against the limit.
  - An import handoff writes `prompt.md`, `evidence-digest.md`, `schema.json`, `intake.json` and `feedback.json` to `architecture/import/handoff/` and expects `result.json` back; any other task writes to `architecture/import/handoff/bmo/`. The person gives their agent one line, which a button copies: "Read `architecture/import/handoff/prompt.md` and follow it; write the result to `architecture/import/handoff/result.json`." That assumes an agent that can read and write files. In the guided import a person can tick "I use a chat app that cannot open files": the prompt then holds everything itself, and the reply is pasted (Wave 15b).
  - A result is refused if its manifest hash does not match the prompt that was shown.
  - A chat question, an import of C2 or C3 and the label suggestions are split into numbered parts, sent directly or through the handoff and paste box (built, Wave 33). Not built: the smaller import for chat-only users (no wave).

  Comparison [interpretation]:

  |                     | Direct API                     | Subscription, through the person                            |
  | ------------------- | ------------------------------ | ----------------------------------------------------------- |
  | Cost                | Per token; a key and a balance | Included in the plan, within the plan's limits              |
  | Setup in dp         | Credential, provider, model    | None                                                        |
  | Who moves the text  | dp                             | The person, by copy and paste or by a file an agent reads   |
  | Size limit          | Known (`runTokenLimit`)        | The chat app's limit is not known to dp                     |
  | Check of the result | Validator and manifest hash    | The same, after the person pastes it back                   |
  | How it fails        | An HTTP error                  | A reply that is cut off, wrapped in prose or not valid JSON |

- Proposal: [interpretation] Build the items in Feature Information on top of A2's handoff for text tasks. The paste box and single-block answers come first; splitting a long prompt into parts, replies across several turns and the chat-only import come second. Validate with unit tests of the reply checker (cut-off, prose-wrapped, invalid JSON, wrong hash) and a manual round trip through a real chat app.
- Technical Notes:
  - Size: M.
  - Links: COD-02, COD-03, COD-08; entry A2.
  - Context limits (COD-08, COD-16): built (Wave 14a) are one window per model and, when it is known, the refusal of a prompt that does not fit and the smaller of the chat app limit and the window in the paste box. Built (Wave 33): a chat question, an import of C2 or C3 or the label suggestions that do not fit are split into previewed parts.
  - Open: whether the file route and the chat route share one prompt (the paste route shares the file route's prompt, except in the guided import, where a chat app can get the prompt of a direct run); how to keep a long import with a chat app going across several replies (the guided import, COD-17, asks the person and needs no replies; one reply of BMO adds suggestions to it).
- Non-Technical Notes: People should be comfortable using their own subscription. A chat app's size limit is not known to dp, so it is the number the person types.

---

# A5 - Manage users and roles from the UI

## A5 - 01

- Status: Built in [Wave 26](waves/wave-26-review.md): roles defined per project with presets, the permissions, the accept step, the people and roles routes, `dp roles` and `dp users` (26a), and the People and permissions page with a People tab, a Roles tab, "What can X do here?" and "Only people I add" (26b). Nothing is left here.
- Feature Information: manage people, roles and permissions from the UI instead of only `dp users`.
- Technical Notes:
  - Links: SEC-04, SEC-05, HUB-07.
- Non-Technical Notes: Hosted accounts and online collaboration are a different, later entry: A6.

---

# A6 - Hosted accounts and online collaboration

## A6 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Accounts and live collaboration for people in different places who want to work in one service without anyone running a server or sharing a folder: the "different accounts" of vision feature E, in full. Two parts. Accounts: a place to run it, sign-up and sign-in (probably through an existing identity provider), recovery, an organisation and a project as owned things, the same permissions and roles, storage for comments (git remains the store for the model itself), TLS, rate limits, backups and the terms under which anyone else's models are kept. Online collaboration: several people edit one project at the same time, see each other's edits as they happen, who is looking at what, and comments arriving live.
- Feature Value to this tool: In 1.0.0 an account is a user in the local users file of one project or hub, and people share a project through git. That fits a team that shares a folder or a server it runs itself. It does not fit people who are apart and want one service, or who want to work in one model at the same time.
- Current Implementation: Only the local, self-hosted form.
  - Sign-in is optional and off by default. With no `.dp/users.json` every request has every permission (`src/server/auth.ts`). Passwords are scrypt hashes; sessions are in memory, end after 12 hours idle, and are lost on restart.
  - dp binds to 127.0.0.1 by default. A non-loopback `--host` refuses to start unless users exist, or `--read-only` or `--insecure` is given. Passwords travel in clear text unless a TLS proxy is in front.
  - There is no hosted server, no sign-up, no password reset, no e-mail.
  - Sharing today is through git commits. The last write wins; the server reloads when a file changes on disk (`Project.reloadIfChanged`, `src/core/project.ts`) and the UI polls a revision tag. Undo and redo are per server process (`undoStack`), so one person can undo another's edit. There is no live push channel and no presence. Comments are kept apart behind one module (`src/core/comments.ts`), which would let them go live first.
- Proposal: [interpretation] Do not build accounts of our own first. Offer sign-in through a standard identity protocol (OpenID Connect) to the self-hosted server, so a team can put dp behind its own provider. Decide after that whether dp is ever offered as a hosted service. For collaboration the order is: live comments and "someone changed this", then presence, then merged edits with per-person undo. Validate the sign-in step with a test provider in automated tests and one real provider by hand; validate collaboration with two browsers on one project and a test of conflicting edits to one element.
- Technical Notes:
  - Size: L.
  - Links: PRO-01, SEC-04, SEC-05, HUB-07, REC-01; [product-vision.md](product-vision.md) feature E.
  - Trade-offs: OpenID Connect for a self-hosted server is a small, bounded change and avoids storing passwords. A hosted service is a large commitment (running it, securing other people's architecture, supporting it) for an open-source tool that makes no money.
  - Open: which identity providers matter first; whether roles come from the provider's groups or stay in dp; how edits merge (per object, as drafts do in `src/core/merge.ts`, or by an operation log) and how that fits git as the store. Two people editing one draft at once belongs here too.
- Non-Technical Notes: Hosting is a business and operating decision more than a feature. Open: whether dp is ever hosted by the project; what a viewer outside the organisation may see.

---

# A7 - Credentials are always encrypted

## A7 - 01

- Status: Built in [Wave 23](waves/wave-23-review.md) (SEC-07)
- Feature Information: Every saved secret is sealed with a key, with no setup step. The key comes from `DP_SECRET_KEY`, else from a key file dp creates on the first save (32 random bytes, mode 0600, in a mode 0700 folder under `$XDG_CONFIG_HOME/dp/` or `~/.config/dp/`; never in a project or hub folder). Saving is refused, with the reason, when neither source works; there is never a fallback to plain text.
- Feature Value to this tool: Two features keep secrets in the credentials store: BMO's provider keys and a git token (Wave 17c). Credentials are saved in the tool, encrypted and secure, without a setup step.
- Technical Notes:
  - Size: S to M.
  - Links: SEC-06, SEC-07; manual test plan MT-DRAFT-163, MT-DRAFT-181 and gap G-36.
  - Trade-offs: the key file is on the same machine as the values, so this protects against the folder leaving the machine (a commit, a zip, a backup elsewhere), not against someone on the account; `DP_SECRET_KEY` from a secret manager is the stronger setting. Losing the key file locks every value until it is restored from a backup or entered again. An operating-system keychain is better protection and needs per-system code; it is an idea, not planned.
- Non-Technical Notes: Built before any real provider call is made.
---

# A8 - System Testing switch (obsolete)

## A8 - 01

- Status: Obsolete. System Testing is on by default as basic testing of calls between services (RUN-06); there is no `--testing` flag and no `--with-system` flag. `dp serve --demo` keeps starting the five demo services.
- Non-Technical Notes: This number is kept so that other entries keep their ids. Basic trace files are in 1.0.0 as part of System Testing's screens (RUN-03).

---

# A9 - Export a whole hub as one static site

## A9 - 01

- Status: Proposed
- Feature Information: One run of the static export writes a site for a hub: an index page that lists the projects the person chose, and one read-only snapshot per project, each made the way PRO-18 makes a project export.
- Feature Value to this tool: A team with several projects shares them as one site instead of one export per project.
- Current Implementation: None for a hub. The one-project export is built (PRO-18, `dp export html PATH --out DIR`, and from the app where dp serves one project, not in a hub): one project, one version, a folder or one file, with a report before it is written. A hub has a home page and a shared catalog (`GET /api/home`, `/api/catalog`), and each project has its own roles (HUB-07, SEC-05).
- Proposal: [interpretation] On top of that export (one project per export; a project where a role has a "Cannot see" list needs `--as ROLE`, and roles are defined per project), run the project export once per project the person names, with the role for each; write a static index page; never include a project that was not named; one review report that lists every project. Validate: a hub of three projects exported with two named shows no trace of the third; two runs give the same bytes.
- Technical Notes:
  - Size: M.
  - Links: PRO-18, HUB-04, HUB-07, SEC-05.
  - The risk is mixing projects with different permissions in one site, so projects are named one by one.
- Non-Technical Notes: Open: whether the catalog and the home page come along, and whether there is one report or one per project.

---

# A10 - Groups of elements

## A10 - 01

- Status: Accepted design, not built
- Feature Information: Groups (layer, bounded context, subsystem, module, organisation unit) as objects in the model that can be queried, tagged, coloured, nested, checked and diffed, not shapes drawn on one diagram. The design: a model can have several dimensions ("Layer", "Bounded context"); an element is in at most one group per dimension; each dimension is a tree. A dimension is a tag group whose values can have a parent. One chosen dimension is mirrored into Structurizr's single `group` string so that Structurizr's tools still see a group.
- Feature Value to this tool: Architects can say "everything in the Payments context" or "everything in the data layer", colour or filter by it, and have a lens, a rule or a diff use it.
- Current Implementation: None. There is no group handling in `src/core/workspace.ts`, `modelUnits.ts` or `modelEdits.ts` (checked). Tag groups exist and give one value per group on an element (`dp.tag.<Group>`, header of `src/core/modelEdits.ts`), with overlays, lenses, `dp check` and diff built on them.
- Proposal: [interpretation] Let the value of a tag group have a parent, with cycle checks and a rule for deleting a value that has children. Mirror one chosen tag group into the `group` string and read it back on load. Validate with a draft that moves an element between groups, `dp diff` output, and a round-trip of the file.
- Technical Notes:
  - Size: M.
  - Links: MOD-02, Wave 8 (rules and presets can use groups), SEC-04 (a role's "Cannot see" list names tags and tag group values, so a value with a parent needs a rule for what the list then hides).
  - Structurizr's `group` is a plain string and cannot carry tags.
- Non-Technical Notes: Several memberships inside one dimension are not planned; if a real model needs them, the colouring rule for an element in two places must be decided first.

---

# A11 - Architecture drift detection

## A11 - 01

- Status: Proposed, builds on the findings of [Wave 6](waves/wave-06-review.md) (built)
- Feature Information: dp compares the model with the code and says where they differ in either direction: a component whose code paths are gone, code no component maps, a relationship with no import behind it, an import with no relationship. Each result is found, not found or not checkable (with the reason), and a person can acknowledge it. A "update the model from code" action writes an ordinary import file from the findings the person picks, so it ends in a draft.
- Feature Value to this tool: A team can see when the model has stopped matching the code, without reading both.
- Current Implementation: Partly. `dp check` warns about missing code paths and unmapped code (`src/import/unmappedCode.ts`, used in `src/core/cliReports.ts`). Imports are found by pattern in the major languages (`src/core/importReader.ts`, `codeReader.ts`, `languagePacks/`). The import file, its checks, the importer and the review already turn a change into a draft (`src/import/`). Missing: a compare step in both directions, the found / not found / not checkable result, `dp drift`, a Drift page, a CI example. The Finding shape, acknowledgements (`dp.acks`), the Findings page and its overlay are built (Wave 6, MOD-19), with missing code paths and unmapped code as two of the findings; drift results would be more rules in `RULES` (`src/shared/rules.ts`) on the same shape, which a project can then switch on and off like any other (MOD-20).
- Proposal: [interpretation] Build on the findings of Wave 6: each difference is a finding with its own kind. Compare the model's relationships and component paths with the imports the code reader finds (COD-06); report each difference as a finding; offer a fix through the import review; add `dp drift [--ref REF] [--fail-on new|any]` and a CI example that fails on new unacknowledged findings. A container-to-container line is found only when a config host points at the other's service name, otherwise not checkable; an external system with no evidence is never "missing". Validate on the demo and on two real repositories.
- Technical Notes:
  - Size: L.
  - Depends on Wave 6 (findings); the reader of Wave 5 is built. A pattern reader is approximate, so every "in the code, not in the model" result is a hint, not a fact.
  - Links: COD-05, COD-06, `docs/import-design.md`.
- Non-Technical Notes: Open: whether drift limited to what the reader can see is worth building, or whether it waits for another way of seeing connections (the person's interview answers, BMO's cited statements). Data drift (a schema or data that changes under its readers) is a different thing and not part of this entry.

---

# A12 - Mentions in comments

## A12 - 01

- Status: Proposed
- Feature Information: Mention a person in a comment (`@name`) so they are told. A mention names a user of the project; the person is told in the bell and can open the thread.
- Feature Value to this tool: A question on an object reaches the person who can answer it.
- Current Implementation: Not built. Notices of new comments and replies are built (Wave 34): the bell's "Since you looked" part lists a thread when someone else wrote in it after the person's own last comment (signed in: only threads the person started, replied to or whose object they own), computed by `src/core/notices.ts` (`NOTICE_SOURCES`) with "seen" kept in the browser (REC-01, CAN-11). A mention is not a kind of notice yet. Threads are kept by `src/core/comments.ts`.
- Proposal: [interpretation] Mentions need a list of people: with sign-in on, the users file; with sign-in off, none. A thread keeps the mentioned names; a new notice source in `NOTICE_SOURCES` lists threads that mention the signed-in person and were added since they last looked (the browser's "seen" record already exists). Validate with unit tests of the parser and a browser test with two users.
- Technical Notes:
  - Size: M.
  - Builds on the notices of new comments (REC-01, CAN-11, Wave 34, built).
- Non-Technical Notes: Works only with sign-in on.

---

# A13 - Turn an idea into a draft

## A13 - 01

- Status: Proposed
- Feature Information: "Start a draft from this idea" on an idea thread creates a draft named after the thread, puts the thread's text in the draft's description and links the two, with no LLM. Later, "Ask BMO to draft this" proposes the change in that draft (preview first).
- Feature Value to this tool: An idea becomes a reviewable change without retyping it.
- Current Implementation: Not built. Ideas are threads (REC-01); drafts are made by hand and hold a title and a description (`Drafts.create` in `src/core/drafts.ts`). BMO reads comments (Wave 2, built).
- Proposal: [interpretation] Step 1, no LLM: create the draft and link both ways. Step 2, now that Wave 2 is built: "Ask BMO to draft this" uses the normal preview, hash and checked answer; the answer is a draft, never main.
- Technical Notes:
  - Size: S for step 1, M for step 2.
  - Files: `src/core/drafts.ts`, `src/core/comments.ts`, `src/assistant/`.
- Non-Technical Notes: A comment is untrusted text; BMO treats it as data and reads comments by authors who may edit the project (REC-03).

---

# A14 - First-run setup wizard

## A14 - 01

- Status: Proposed
- Feature Information: A guided first run: set up an LLM (or skip), create the first project, choose how to start (from code, by hand, with LLM help), add people and permissions.
- Feature Value to this tool: A new user reaches a useful model without finding each setting.
- Current Implementation: Parts only. The "How do you want to start?" step is built (Wave 15a, HUB-01; the copy of another project since Wave 24) and is not the wizard: from code with or without an LLM, by hand, by hand with LLM help, the demo, a model in a folder, a copy of another project, in the New project dialog (`ui/src/pages/NewProjectDialog.tsx`, rules in `ui/src/startChoice.ts`) and, without the last three, on an empty landscape (`ui/src/common/EmptyState.tsx`). A choice that uses an LLM offers to connect one. The guided import (COD-17) leads from the scan to the first drafts, and BMO can add suggestions to its questions (Wave 15b). BMO setup is also on the Credentials page (`ui/src/pages/BmoSettings.tsx`). Missing: one flow that joins these steps with people and permissions.
- Proposal: [interpretation] BMO is on by default (A2) and the start step exists, so the wizard only links existing steps. Validate with a browser test of a clean install taking each path, including "skip the LLM".
- Technical Notes:
  - Size: M.
  - Links: HUB-01, A2, Wave 26 (the People and permissions page).
- Non-Technical Notes: Every step can be skipped; dp works without an LLM.

---

# A15 - Record a flow from here

## A15 - 01

- Status: Proposed, after 1.0.0
- Feature Information: From a chosen line, System Testing groups the calls that follow it and offers "save as flow", so a flow is the result of a run and not only drawn by hand. A flow stays the plan; System Testing is the run.
- Feature Value to this tool: Architects see where data really goes from a starting point and keep it as a flow they can diff and review.
- Current Implementation: Flows are drawn by hand (`src/core/flows.ts`). The flow player follows a paused call and marks steps live, watched or not live (`ui/src/testing/flowTesting.ts`). The run log records a trace id only when the caller sends a `traceparent` header (`src/server/testSession.ts`). Nothing groups calls into a path.
- Proposal: [interpretation] Group by `traceparent` when present, else by time window; show the group as a draft flow; the person edits and saves it. Validate on the demo system, whose services would forward `traceparent`.
- Technical Notes:
  - Size: M.
  - Links: RUN-06, RUN-01, flows. Open: grouping without a trace id mixes concurrent requests.
- Non-Technical Notes: Needs System Testing (RUN-06).

---

# A16 - Architecture anti-patterns from observed behaviour

## A16 - 01

- Status: Proposed, after 1.0.0 (builds on the basic trace files of 1.0.0, RUN-03, and on [A32](#a32---detailed-trace-analysis))
- Feature Information: dp finds anti-patterns in how a running system behaves (chatty or repeated calls, cycles and deep chains, the observed A/B split) from trace files or other telemetry, and labels each as a suggestion for a person to check.
- Feature Value to this tool: A model shows what is allowed; observed behaviour shows what the system does.
- Current Implementation: dp reads OpenTelemetry trace files and lays one trace over the model (`src/core/traces.ts`, `src/server/routes/traces.ts`, `ui/src/testing/TraceView.tsx`). The reference library (REC-06, built in Wave 3) holds a team's own written notes and finds nothing; the anti-patterns dp finds from the model and code (rules, BMO review) are separate (Waves 8, 11). Nothing analyses many traces (see A32). Nothing is collected live.
- Proposal: [interpretation] Compute counts and chains from trace files without an LLM; BMO may read the figures dp computes, never produce them. Trace files exported from any telemetry tool are enough for a first cut, so a live cloud telemetry connection is not required to start. Validate on recorded trace files with known patterns.
- Technical Notes:
  - Size: L.
  - Open: whether trace files are enough or a live collector is needed.
- Non-Technical Notes: Needs the detailed trace analysis of A32, which comes after 1.0.0 (1.0.0 has basic trace files only). The "look here" findings that dp computes from the model alone (Wave 6) are a separate, earlier thing.

---

# A17 - Real-time collaboration (merged into A6)

## A17 - 01

- Status: Merged into [A6](#a6---hosted-accounts-and-online-collaboration)
- Non-Technical Notes: Online collaboration is part of "Hosted accounts and online collaboration". This number is kept so that other entries keep their ids.

---

# A18 - Enterprise scale

## A18 - 01

- Status: Proposed, after 1.0.0
- Feature Information: dp stays fast and usable for large organisations: hundreds of projects, thousands of elements in a model, long git histories, big codebases.
- Feature Value to this tool: 1.0.0 is a local project; larger organisations need to know where it stops.
- Current Implementation: Local only. A project's whole model is held in memory and rewritten per edit (`src/core/project.ts`, `src/core/util.ts`). A hub builds one app per project when first used (`src/server/hub.ts`). The scan has limits (20,000 files, 25 folders deep; `src/import/intake.ts`). Wave 28a plans a generated model of more than 100 containers with time budgets (`docs/waves/wave-28-quality-for-1-0.md`). Nothing is tested beyond that.
- Proposal: [interpretation] Measure first: scale the Wave 28a model up, find the first limit (diagram computation, diff, merge, hub home page, scan), then decide what to change. Validate with time budgets in CI.
- Technical Notes:
  - Size: L.
  - Open: whether a large model needs splitting across files or an index; how a hub of hundreds of projects lists and searches.
- Non-Technical Notes: Single sign-on (see A6) and a per-hub audit log (A27) are separate needs of enterprises and are not part of this entry.

---

# A19 - Architecture beyond software

## A19 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Other architectures next to software architecture: detailed data architecture, infrastructure (including deployment), and security (including risk storming sessions).
- Feature Value to this tool: One model could serve the data, infrastructure and security architects of the same system.
- Current Implementation: Partly, for data and security only as hints. A shared catalog with data readers and writers (`src/core/catalog.ts`, `ui/src/panels/DataSections.tsx`), a sensitive-data marker and characteristics per object (`dp.sensitive`, `dp.characteristics` in `src/core/modelEdits.ts`), and a built-in Security lens (MOD-13). Missing: deployment diagrams, infrastructure nodes, a risk model (risk per part and characteristic, an assessment grid, private scoring), data lineage beyond the catalog.
- Proposal: [interpretation] Take one area at a time after 1.0.0, each as a new set of diagram kinds and checks on the same model; start with the area users ask for first. Validate with a demo model for each.
- Technical Notes:
  - Size: L per area.
  - Links: `docs/product-vision.md` (scope), MOD-13, SEC-04.
- Non-Technical Notes: 1.0.0 is software architecture only.

---

# A20 - Import diagrams and workspaces from other tools

## A20 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Bring a model or a diagram from another tool into dp, in a draft the person reviews. First, a Structurizr workspace JSON file: its elements, relationships and views become an import file that goes through the usual checks. Then a diagram drawn in a modelling or drawing tool: shapes and labels become elements and relationships. In 1.0.0 only the dp import file is read ("convert a DSL file outside dp").
- Feature Value to this tool: Teams with existing diagrams do not redraw them.
- Current Implementation: The route in exists but not for drawings. An import file (`src/import/schema.ts`), its checks (`checks.ts`), the importer into a draft (`importer.ts`) and the review (`review.ts`) are built; BMO has import tasks (`src/assistant/importTasks.ts`: `import-level`, `describe-to-model`, `suggest-labels`). No reader of any drawing format exists in `src/` (searched).
- Proposal: [interpretation] A drawing has shapes and labels, not a model, so it needs BMO: a reader turns the drawing file into plain text (shapes, labels, lines), BMO proposes the C4 kind of each shape and each relationship, and the result is an import file that goes through the usual checks into a draft. What maps to nothing is listed, not dropped. Validate on a few real diagrams, scoring the share of shapes mapped correctly.
- Technical Notes:
  - Size: L.
  - Needs an LLM (BMO) for the mapping; without one, only the reader's plain-text listing is possible.
- Non-Technical Notes: The workspace JSON comes first because dp already writes that format; drawing formats come after, and which ones is open. The workspace import is after 1.0.0.

---

# A21 - Cloud web app and desktop app

## A21 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Two ways to run dp without a command line: an installable desktop app, and a cloud web app that people sign in to.
- Feature Value to this tool: People who do not use a terminal can use dp.
- Current Implementation: dp is a Node.js server and command line (`dp serve`) with the UI in the browser, bound to 127.0.0.1 by default (`src/cli.ts`); it is installed from GitHub, not from npm (`docs/CONTRIBUTING.md`, "Making a release"). No desktop shell and no hosted service exists. The static export (PRO-18, Wave 21) gives a read-only snapshot, not an editor.
- Proposal: [interpretation] Desktop: a shell that starts the server on a free port and opens a window; no change to the server. Cloud: see A6 (accounts and online collaboration); it is mainly an operating decision. Validate the desktop shell on macOS and Linux (Windows is A33).
- Technical Notes:
  - Size: M (desktop shell), L (cloud).
  - Links: STK-01, A6.
- Non-Technical Notes: Hosting is a business decision more than a feature (see A6).

---

# A22 - Live web UI inspector

## A22 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Open the running web application of a system inside dp, click in it, and see which calls each click makes and which parts of the C4 model they touch. The likeliest reading is the live UI inspector that was pushed to the future. The other reading, a live shared web UI for C4 (hosted and collaborative), is A6 and A21.
- Feature Value to this tool: Someone clicking in a real UI sees the architecture behind it.
- Current Implementation: The inspector itself is not built. Parts it would use are: API endpoints on relationships (`dp.endpoints`, `src/core/endpoints.ts`), which match a seen HTTP call to a relationship; an address per element (`dp.run.url`, with the older `dp.ui.url` read as a fallback by `runUrlOf` in `src/core/modelEdits.ts`); and System Testing's intercept points, which already watch calls on local ports (`src/server/interceptProxy.ts`, RUN-06). Missing: the framed page, click reporting, attributing calls to a click.
- Proposal: [interpretation] Use System Testing's intercept points rather than a proxy of the page: point the UI's backend address at a point, record the calls, and attribute them to a click by trace id when the UI sends `traceparent`, else by a time window. Validate on the demo system's web page.
- Technical Notes:
  - Size: L.
  - Links: RUN-06, RUN-07, A15.
  - A window-based attribution is approximate and mixes concurrent clicks.
- Non-Technical Notes: Needs System Testing (RUN-06). A page shown inside dp needs a decision on the server's frame protection.

---

# A23 - Light theme

## A23 - 01

- Status: Built (Wave 32b, MOD-14). Nothing is left here.
- Feature Information: A light colour scheme next to the dark one, with exports in the chosen scheme.
- Feature Value to this tool: Readers who work in bright rooms or print diagrams get a readable scheme; the static export looks the same as the page.
- Technical Notes:
  - Links: MOD-14, PRO-18, PRO-25.
- Non-Technical Notes: A downloaded picture takes the theme on screen. An export follows its reader's computer. The choice is under Settings, in both.

---

# A24 - System Testing against a draft

## A24 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Test the calls of a draft's model: the intercept points use the draft's endpoints and relationships, while the targets (the addresses dp forwards to) still come only from the main model.
- Feature Value to this tool: A planned change to a call between services can be tried against the real services before it is applied.
- Current Implementation: Intercept points resolve against the main model only, never a draft (`src/core/testing.ts`, `src/server/testSession.ts`, RUN-06). Drafts are separate projects with their own folder (`src/core/drafts.ts`).
- Proposal: [interpretation] Let a session be opened on a draft: match calls against the draft's `dp.endpoints`, mark calls that match only the draft, and refuse any target address that main does not list, so a draft cannot point dp at a new host. Validate with tests of a draft that adds an endpoint, and one that tries to add a target.
- Technical Notes:
  - Size: M.
  - Links: RUN-06, RUN-07, DRF-04.
- Non-Technical Notes: A draft is editable by people who cannot change main, so targets must never come from it.

---

# A25 - Typed revisit triggers for decisions

## A25 - 01

- Status: Proposed, after Waves 7 and 8
- Feature Information: A decision's "revisit when" becomes a rule dp can check: a date, a metric over a limit (from the model metrics of Wave 7), or a rule that fails (from the rules of Wave 8). A decision whose trigger has fired needs a look.
- Feature Value to this tool: A decision is looked at when the reason for it may have changed, without a person remembering.
- Current Implementation: Triggers are ticked by people. Decision files hold kinds, alternatives, triggers and review dates (`src/core/decisions.ts`, REC-04). Nothing computes a trigger.
- Proposal: [interpretation] A small fixed grammar for the three kinds, written in the decision file's front matter; the "needs a look" list reads them; BMO may suggest triggers later, never set them. Validate with tests of each kind firing and not firing.
- Technical Notes:
  - Size: M.
  - Links: REC-04; Waves 7 and 8.
- Non-Technical Notes: Until then a person ticks the trigger.

---

# A26 - A read-only embed route

## A26 - 01

- Status: Proposed, only if people ask
- Feature Information: A route that serves one read-only diagram so that another page can show it in a frame.
- Feature Value to this tool: A team can put a diagram on its own wiki page.
- Current Implementation: None on purpose. The server forbids being shown in a frame (SEC-01); the advice is to open dp in its own browser tab. The static export is the way to share a read-only view.
- Proposal: [interpretation] A separate route, off by default, that allows a frame only from hosts the person lists, serves no editing and no sign-in page. Validate with a test that no other route can be framed.
- Technical Notes:
  - Size: S to M.
  - Links: SEC-01, PRO-18.
- Non-Technical Notes: The static export covers most needs, so this waits for a request.

---

# A27 - A per-hub audit log

## A27 - 01

- Status: Proposed, after 1.0.0, if asked
- Feature Information: One file per hub that records who did what: sign-ins, role changes, project adds and removes, applies, pushes, credential changes. Never a secret or a body.
- Feature Value to this tool: A team that runs a hub can answer "who changed this, and when".
- Current Implementation: Error lines name the project and the person. `dp serve --log-requests` writes one line per request to standard error (Wave 27); the line holds the route pattern, never a path value. Git history records model changes. There is no audit file.
- Proposal: [interpretation] An append-only file next to `hub.json` with one JSON line per event; `dp audit` to read it. Validate with tests that no event holds a secret.
- Technical Notes:
  - Size: M.
  - Links: HUB-04, SEC-04.
- Non-Technical Notes: Enterprise needs (A18) may ask for more than this.

---

# A28 - Import of classic code metrics from a report

## A28 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Read a report that a metrics tool already wrote (complexity, coupling, cohesion) and show the figures on the matching components, labelled by their source.
- Feature Value to this tool: Figures dp does not compute, such as cohesion within a class, can still be seen next to the model.
- Current Implementation: dp computes coupling, instability and cycles from the model's lines, and the same kind of numbers from the code scan (COD-12, built in Wave 7). The Metrics page names what it does not compute: cohesion within a class, complexity, abstractness and distance, which need a parser dependency that is not in 1.0.0. No report reader exists.
- Proposal: [interpretation] One import format for figures keyed by file or component, checked like the import file; figures are shown as "from a report", never as dp's own. Validate on one real report.
- Technical Notes:
  - Size: M.
  - Links: COD-12; Wave 7.
- Non-Technical Notes: Which report formats come first is open.

---

# A29 - Choose which accounts' text reaches BMO

## A29 - 01

- Status: Proposed, after 1.0.0
- Feature Information: A person with the `bmo.settings` permission switches, per source (comments, notes, decisions, attachments' text), whether the text written by some accounts is sent to BMO.
- Feature Value to this tool: A team that does not trust text from every account can keep it out of a prompt.
- Current Implementation: BMO reads comments whose author may edit the project; other threads only when a person picks them (REC-03). Every block is labelled and shown in the preview, and text answers carry citations that dp checks against the pack sent (`src/assistant/citations.ts`); text is not vetted and BMO treats it as data (COD-11).
- Proposal: [interpretation] A per-source, per-role list in BMO's settings; the preview shows what was left out and why. Validate with tests that an excluded source never reaches a prompt.
- Technical Notes:
  - Size: S to M.
  - Links: COD-11, REC-03.
- Non-Technical Notes: The default stays as above.

---

# A30 - A head-and-tail view for large code files

## A30 - 01

- Status: Proposed, after 1.0.0
- Feature Information: A read-only view of the first and last part of a code file larger than 1 MB, with a plain message that the middle is not shown.
- Feature Value to this tool: A person can see what a very large generated or legacy file starts and ends with without opening an editor.
- Current Implementation: Code files over 1 MB are refused for reads and writes. The message names the size and says to edit the file outside dp (`src/core/codeFiles.ts`).
- Proposal: [interpretation] A read route that returns two slices of fixed size with their line numbers; never editable, never sent to BMO. Validate with a 5 MB file.
- Technical Notes:
  - Size: S.
  - Links: SEC-02.
- Non-Technical Notes: None.

---

# A31 - Observed calls as evidence for check-decisions

## A31 - 01

- Status: Proposed, after 1.0.0
- Feature Information: The `check-decisions` task of Wave 11 also reads calls seen by System Testing, so a decision such as "service A never calls service B" is checked against what really happened.
- Feature Value to this tool: A decision is checked against behaviour, not only against the model and the code.
- Current Implementation: `check-decisions` (built in Wave 11, COD-18) reads the model, what people wrote about it and the code, and nothing that runs. System Testing keeps a run log in memory (RUN-06).
- Proposal: [interpretation] Offer the run log's call list (method, path, relationship, status; no bodies) as one more labelled block, "observed", in the preview. Validate with a decision that the log contradicts.
- Technical Notes:
  - Size: S to M.
  - Links: RUN-06, REC-04, COD-18.
- Non-Technical Notes: A short run log is weak evidence; the block says how many calls it holds.

---

# A32 - Detailed trace analysis

## A32 - 01

- Status: Proposed, after 1.0.0
- Feature Information: dp goes beyond the basic trace files of 1.0.0: more formats (Jaeger and Zipkin), a live collector, durations with the critical path and self time (to find bottlenecks), backtracking from a trace to its code, and trace data as BMO evidence.
- Feature Value to this tool: A person sees where time goes in one real request and which part of the model it belongs to, not only which path it took.
- Current Implementation: dp reads OpenTelemetry trace files (OTLP JSON) from one folder (`dp serve --traces`), matches spans to elements and hops to relationships, shows hops the model lacks as differences, and draws one trace in System Testing's screens (`src/core/traces.ts`, `src/server/routes/traces.ts`, `ui/src/testing/TraceView.tsx`, RUN-03). No other format, no live collection, no durations analysis, no backtracking from a trace, and BMO does not read traces.
- Proposal: [interpretation] Add one reader per format behind the same matching; compute durations, the critical path and self time without an LLM; offer a trace's figures as a labelled "observed" block to BMO, masked like other observed data (RUN-02). Validate on recorded trace files with known timings.
- Technical Notes:
  - Size: L.
  - Links: RUN-03, RUN-02, A16 (anti-patterns from telemetry stays its own feature), A31.
  - Open: whether trace files are enough or a live collector is needed.
- Non-Technical Notes: Until it is built, a trace shows the path and the differences from the model, not the time spent.

---

# A33 - Windows support

## A33 - 01

- Status: Proposed, after 1.0.0
- Feature Information: dp runs on Windows as well as macOS and Linux.
- Feature Value to this tool: People on Windows can use dp without a Linux subsystem.
- Current Implementation: dp supports macOS and Linux only (STK-01). The Windows branches were removed (the browser opener in `src/cli.ts`, the shell flag in `scripts/ci-local.ts`, the Windows guards in `tests/unit/auth.test.ts`). The file opener of Wave 16b uses `open` and `xdg-open` only. The key file sits under `$XDG_CONFIG_HOME/dp/` or `~/.config/dp/` (SEC-07).
- Proposal: [interpretation] Add Windows paths and line endings, a browser opener, a key folder under the user's application data, the file opener (with its never list tested), and a Windows runner in CI. Validate with one run of `dp serve --demo` and the manual test plan on a Windows machine.
- Technical Notes:
  - Size: M to L.
  - Links: STK-01, SEC-03, SEC-07.
  - Open: a Windows machine or CI runner is needed.
- Non-Technical Notes: Until then, Windows users run dp in a Linux environment on their machine.

---

# A34 - Larger and more kinds of attached files

## A34 - 01

- Status: Proposed, after 1.0.0
- Feature Information: attachments go beyond today's types and size: files over 10 MB, video and audio, and a permission per file (who may open or remove one file) instead of one `attach` permission for the project.
- Feature Value to this tool: A recorded walkthrough or a large diagram export can sit next to the thing it explains, and a sensitive file can be limited to some roles.
- Current Implementation: the store holds images, PDF, docx, xlsx, pptx and text files, up to 10 MB each and 500 MB per project, checked by their bytes (`src/core/attachments.ts`, REC-07). Video and audio are refused. `attach` is one project permission (SEC-04); files have no permission of their own. A stored file that only hidden parts refer to is not there for a role with a "Cannot see" list (`src/server/seenFiles.ts`).
- Proposal: [interpretation] Allow a larger file only as a reference on this computer (SEC-03) or in a store outside git; add video and audio types only with a check dp can make of their bytes; add a visibility rule per file next to the "Cannot see" lists of the roles, which name tags of elements and no files. Validate with the attachment tests plus a file over the cap.
- Technical Notes:
  - Size: L.
  - Links: REC-07, SEC-03, SEC-04.
  - Open: whether large files belong in git at all; whether a media file can be checked for anything that matters.
- Non-Technical Notes: Until then, a file over 10 MB is referenced as a file on this computer, and a sensitive file is kept out of the project.

---

# A35 - Very large code files and highlighted compare

## A35 - 01

- Status: Proposed, after 1.0.0
- Feature Information: a read-only head-and-tail view for code files over 1 MB, and highlighting of the differences in the code Compare view of a draft.
- Feature Value to this tool: A person can look at a large generated or legacy file in dp, and can see what a planned code edit changes without reading two panes line by line.
- Current Implementation: a code file over 1 MB does not open in dp, and the code level reads only its first 1 MB (`MAX_BYTES`, `src/core/codeFiles.ts`, SEC-02). The Compare tab of a draft shows the planned change and the code folder's file side by side with no highlighting (`ui/src/panels/CodePickers.tsx`, DRF-02).
- Proposal: [interpretation] Show the first and last part of a large file read-only, with the size named; mark changed lines in Compare with a line diff computed in shared code. Validate with a large generated file and a draft that changes a few lines.
- Technical Notes:
  - Size: S to M.
  - Links: DRF-02, SEC-02, COD-04.
  - Open: how many lines to show at each end.
- Non-Technical Notes: Until then, edit or read a very large file outside dp.

---

# A36 - Local references in notes and sticky notes

## A36 - 01

- Status: Proposed, after 1.0.0
- Feature Information: a note or a sticky note can reference a file on this computer and open it, as an element, a decision or a comment can.
- Feature Value to this tool: A note that explains a spreadsheet or a spec can point at it without copying it into the project.
- Current Implementation: elements, relationships, diagrams, comments and decisions take `{local}` references with a Reference button and an Open button where dp runs on this computer (REC-07, SEC-03). Notes and sticky notes are Markdown only and take no local reference (`src/shared/markdown.ts`).
- Proposal: [interpretation] Allow a reference list on a note or sticky note the way `dp.attachments` works on an element; never turn a path written in Markdown text into an open link. Validate with the open tests on a note.
- Technical Notes:
  - Size: S.
  - Links: REC-07, REC-03, SEC-03.
- Non-Technical Notes: Until then, reference the file on the object the note is about.

---

# A37 - Microservice architecture planning and repo integration

## A37 - 01

- Status: Proposed, after 1.0.0
- Feature Information: Import several repositories that are already downloaded, as the parts of one microservice system. Each repo serves one part of the application and becomes a container (or a group of containers) in one model. The code import finds the calls between repos and proposes them as relationships. The same model can then be used to plan a microservice architecture: split, merge or add services in a draft and see which repos each change touches.
- Feature Value to this tool: Most real systems are many repos, not one. Today the person must put every repo under one folder and review one flat scan. A repo-aware import gives one C2 container per repo and the calls between them, which is the picture an architect needs.
- Current Implementation: Partly, by accident; nothing is repo-aware.
  - Works: one code root is scanned as one tree (`scanRepo`, `src/import/scan.ts`), so a parent folder holding several repos is scanned; each fact carries its path (for example `orders/package.json`); `dp.code.paths` holds root-relative paths (`src/core/modelEdits.ts`, `CODE_KEY`), so a container can point at `orders/`; a relationship can already hold `dp.endpoints`, `dp.code.from` and `dp.code.to`.
  - Missing: a list of repos with a name each; a repo-to-container mapping and one C2 candidate per repo; cross-repo relationship candidates (an env host, compose service name, port or route in repo A that matches repo B); per-repo git refs (`GitCode` reads one repo, `src/core/codeFiles.ts`), so `dp diff --code`, the coding plan's progress check and drift are single-repo; per-repo scan limits and per-repo "unmapped code" warnings (`src/import/unmappedCode.ts`); a place on the Import page and in the settings to add repos. `--code-root` is one folder in every command that reads code (`serve`, `check`, `diff`, `scan`, `import`, `plan`, `context`, `find`, `bmo run`, `export html`).
  - By hand today: the guided import asks whether the code is one repository of several and which parts live in another one, and adds those as containers without code (Wave 15a, COD-17).
  - Left out on purpose: "Scanning more than one repository at a time" was out of scope in Wave 15 ([review](waves/wave-15-review.md)). A hub of one project per repo gives separate models, not one combined model.
- Proposal: [interpretation] Three steps, each useful alone.
  1. A `repos` list (name and folder under the code root). The common parent stays the code root, so `CodeSource` and every stored path stay as they are. The scan tags each fact with its repo and proposes one C2 candidate per repo. Validate on the demo plus a three-repo fixture (`tests/unit/importFixture.ts` style).
  2. Cross-repo relationship candidates from env hosts, compose names, ports and route lists, listed as low-confidence items in the import review. Validate by the share of known calls found in a fixture with the calls written down.
  3. Per-repo git refs, drift and unmapped-code warnings. Planning (split or merge a service in a draft, and which repos change) uses drafts and the coding plan (`src/core/codingPlan.ts`) once the repo is a known part of an element.
- Technical Notes:
  - Size: M (step 1), M (step 2), L (step 3 and planning).
  - Trade-off: requiring one common parent folder is cheap and keeps path safety unchanged; repos in unrelated folders need a multi-root `CodeSource` and a rework of the path-confinement rules (symlinks and `..`). Symlinks inside one folder are refused today (`codeFiles.ts`), so using them would need a deliberate allowance.
  - A new `dp.*` key or sidecar field for repos needs an additive format and a public-surface update (`npm run surface:update`); compat fixtures stay untouched.
  - Links: COD-02, COD-03, A20, A28.
- Non-Technical Notes: Open: do the repos share a parent folder, or live anywhere on disk? Does a repo map to one container or to several? The scan stays offline and needs no LLM; BMO may help label candidates. Documents to change when built: `docs/import-design.md`, the README import section, `docs/waves/README.md`.

---

# A38 - Policy letters on data access ("allowed" beside "does")

## A38 - 01

- Status: Proposed, not planned (a second set of letters needs a decision first)
- Feature Information: a second set of letters on a person or container, saying what the model's owner allows (allowed), beside the letters that the lines do (does). The Data access page would then show where the two differ.
- Feature Value to this tool: A reader can see where a path reaches data that policy does not allow, not only what the path does.
- Current Implementation: Letters on a line record what it does (C, R, U, D, MOD-17). The Data access page shows what a path can reach (MOD-17). There are no policy letters: MOD-17 records that a role's allowed letters are not modelled for now, because a second set of letters is a second thing to keep true. dp's own permissions (SEC-04) are a different thing and are not policy about data.
- Proposal: [interpretation] Add an "allowed" letter set to the same `dp.data.access` rows, or to a separate property on the person, with a cell mark where "does" goes beyond "allowed". Validate on a model with one known gap and one known match.
- Technical Notes:
  - Size: M.
  - Links: MOD-17, SEC-04.
  - Open: whether the policy belongs in the model or in a decision record; whether a gap is a `dp check` warning.
- Non-Technical Notes: Until then, write the policy as a note on the person, or as a decision record that says what the person may do with the data.

---

# A39 - Canary and blue/green releases on deployment diagrams

## A39 - 01

- Status: Proposed, after 1.0.0 (deployment diagrams come first)
- Feature Information: a deployment diagram shows two copies of one container in one environment, with the share of traffic that each copy takes (a canary release, or a blue/green switch).
- Feature Value to this tool: The release plan is in the model next to the structure, not only in a deployment tool.
- Current Implementation: dp has no deployment diagrams. A line can carry a condition as text, such as "10% of users" (MOD-17), and dp does not evaluate it. The C4 book notes cover deployment diagrams (`docs/notes/c4-model-brown.md`, lines 123 to 132) but do not name canary or blue/green releases.
- Proposal: [interpretation] Build deployment diagrams first, then give a deployment node a version and the share of traffic on its routing line. Validate on a model of a canary release and of a blue/green switch.
- Technical Notes:
  - Size: L.
  - Links: MOD-17 (the condition the split can use until then).
  - Open: whether the share belongs on the line's condition or on the node.
- Non-Technical Notes: Until then, the split is modelled as a condition on the line and a note, as the section on A/B tests and feature flags of the [user guide](user-guide.md) says.

---

# A40 - Observed A/B split from telemetry

## A40 - 01

- Status: Proposed, after 1.0.0 (runtime telemetry is not planned for 1.0.0)
- Feature Information: dp counts how calls really split between the variants of an experiment, from telemetry that records which variant each request used, and shows the share on the variant's flow.
- Feature Value to this tool: The model says what a condition is; the observed split says how much traffic took each path.
- Current Implementation: dp reads OpenTelemetry trace files (`src/core/traces.ts`), and it sees a variant only when an app puts that attribute on its spans. Conditions on lines (MOD-17) are text and are not evaluated. OpenTelemetry's feature flag convention (a `feature_flag.evaluation` event with the flag key and the variant; its status is Release Candidate, as the planning notes of Wave 4 record) is not read. Nothing is collected live.
- Proposal: [interpretation] Count the variant attribute in the trace files dp already reads, per flow variant, with no LLM. Validate on trace files with a known split.
- Technical Notes:
  - Size: M.
  - Links: [A16](#a16---architecture-anti-patterns-from-observed-behaviour) (anti-patterns from observed behaviour; this entry is the split only), A32 (detailed trace analysis), MOD-17, RUN-03.
  - Open: which attribute names to read; the convention is not yet stable.
- Non-Technical Notes: Needs trace files that record the variant. Until then, measure an experiment with an event store, as an ordinary data flow.

---

# A41 - Change counts and files with no import line on the Metrics page

## A41 - 01

- Status: Proposed, after 1.0.0
- Feature Information: The tab "From the code scan" of the Metrics page also shows, per container and folder, how often its files changed lately (from git), and the source files that no other file imports and that import none.
- Feature Value to this tool: A folder that many others depend on and that changes every week is where a change costs most. A file with no import line may be unused, or be reached in a way dp does not see.
- Current Implementation: The tab shows files, languages, size and coupling (COD-12, Wave 7). The scan keeps imports between folders, not between files, and reads no git history. dp starts git to read a repository in one place, with a repository's own programs turned off (`src/core/gitRun.ts`).
- Proposal: [interpretation] Count the commits per file in a chosen period with one `git log` through `gitRun.ts`, and add them up per folder. For files with no import line, let the scan keep the list of such files beside its folder imports. Validate on a repository with a known history and one known unused file.
- Technical Notes:
  - Size: M.
  - Trade-off: a git history can be long, and a shallow clone has only part of it; the count needs a period and a cap, and must say what it covers.
  - Links: COD-12, COD-06, A28.
- Non-Technical Notes: Open: which period to count (for example 90 days). A file with no import line is not proof that it is unused: a framework may load it by name.

---

# A42 - A rule for calls that wait between containers that scale differently

## A42 - 01

- Status: Proposed, no release version. It needs nothing that is not built; the needed stars of a container (MOD-14) would be a second input.
- Feature Information: A rule finds a line on which one container waits for another, when the two have very different ratings for how they scale.
- Feature Value to this tool: A container that takes many requests and waits for one that cannot keep up fails under load, however well it scales itself. A queue between the two takes up bursts, although it can overflow. The book on architecture fundamentals has this example, an auction service that waits for a slow payment service (`docs/notes/fundamentals-of-software-architecture-richards-ford.md`, "Synchronous communication", p. 99 to 100).
- Current Implementation:
  - Ratings are `dp.characteristics`, current and needed stars from 1 to 5 on an element (MOD-14). Scalability and Elasticity are in the default list (`src/core/designPerspectivesFile.ts`), and a project can change its list.
  - dp knows which kinds of line wait for an answer: a synchronous API, a database connection and a cloud service (`WAITS` in `src/core/rules/runtime.ts`). The rule `runtime/long-chain` uses it.
  - No rule reads the stars today (`structure/many-driving` reads the "driving" marks only). MOD-20 names this one among the rules that were left out.
- Proposal: [interpretation] Add a row to the table in `src/shared/rules.ts` and a check in `src/core/rules/runtime.ts`, with a limit for how many stars apart the two containers are. Put it in a preset that a project switches on, because a rule in no preset is on in every project (`ruleState`). A line whose container has no rating, or whose kind is not known, is "not checked" and never clean. Validate on a model with one known pair, one pair with a queue between them, and one unrated container.
- Technical Notes:
  - Size: S.
  - Trade-off: stars are a person's judgement, so the class is heuristic and a finding stays a suggestion (MOD-20). Where few containers are rated, the rule mostly says that it could not look.
  - Links: MOD-14, MOD-20, COD-12.
  - Open: which characteristics count when a project changed its list; whether the current or the needed stars are compared; from how many stars apart the rule finds; which preset it goes in.
- Non-Technical Notes: Until then, read the Scalability overlay beside the lines of a container diagram, or use the preset Microservices, which finds long chains of calls that wait for each other in a flow.

---

# A43 - Hide a single field from a role

## A43 - 01

- Status: Proposed, no release version
- Feature Information: A role's "Cannot see" list can also name a kind of field, such as the cost, the notes or the sensitive information of every element, while the elements themselves stay in view.
- Feature Value to this tool: A partner may see every part of a design and still not what it costs. Today the choice is the whole element or nothing.
- Current Implementation: A list names tags, and dp hides whole elements with what belongs to them (SEC-04, `src/core/visibility.ts`). Every property, decision field and part of the sidecar already has a row in one table that says how it is cleaned for a role (`CLEANED` in `src/core/visibleModel.ts`), which is where a field could be left out. A lens can leave sections out of the panels, but that hides nothing on the server (MOD-13).
- Proposal: [interpretation] Start with a short, fixed list of fields that a role can name, not with any property. Leave the field out of the version the role sees, and refuse a change of it with the sentence that is there for hidden parts. Totals made from such a field go too, because one total next to a guess gives the value away. Validate with the test that walks every route, and with one role that sees no cost.
- Technical Notes:
  - Size: M.
  - Trade-off: a missing field on a visible element tells the person that something was there, which a hidden element does not. The page needs a mark for it, such as "not shown to your role".
  - Links: SEC-04, SEC-08, MOD-09.
  - Open: which fields; whether a role that cannot see the cost may set it.
- Non-Technical Notes: Until then, keep such a value out of the model, or tag the element so that the role does not see it at all.

---

# A44 - Read YAML contracts

## A44 - 01

- Status: Proposed, no release version
- Feature Information: A relationship's contract can name an OpenAPI or JSON Schema file that is written in YAML, not only in JSON.
- Feature Value to this tool: Most OpenAPI files that people write by hand are YAML. Today a team exports them to JSON first, in CI or by hand, and points the contract at the exported file.
- Current Implementation: Contracts are built (MOD-21) and read JSON only. The text of a file is parsed in one place (`readContractText` in `src/core/contractShape.ts`), and everything after it works on the parsed document, so the fingerprint, the fields and the comparison need no change. There is no YAML parser in the server: the import scan reads what it needs from YAML files line by line, which is not enough for a contract.
- Proposal: [interpretation] Add one well-known YAML parser as a dependency and use it for contract files only. Read the types that JSON has and refuse the rest with a sentence (tags of a language, a file with several documents). Keep the limits: 1 MB, and a limit on aliases, which can make a small file very large. Validate with one contract in both forms: it has to give the same fingerprint, so that changing from the exported JSON to the YAML file asks nobody to check again.
- Technical Notes:
  - Size: S to M.
  - Trade-off: dp has five runtime dependencies (two of them only for `dp mcp`), and each one more has to be kept up to date and trusted with files from a repository. The owner decided on JSON only for the first version (Wave 13, Q13.1) and decides on the dependency when this is built.
  - A mark names its file, so a contract that moves from `openapi.json` to `openapi.yaml` is a file that moved (MOD-21).
  - Links: MOD-21, STK-02.
  - Open: which parser; whether dp shows the line in the YAML file where a field is.
- Non-Technical Notes: Until then: most tools for OpenAPI can write JSON in one command, which fits in the CI job that runs `dp contracts`.

---

# A45 - Code in the prompt of the label suggestions

## A45 - 01

- Status: Proposed, no release version
- Feature Information: When BMO suggests labels for the lines that say only "Uses", it gets a little of the code that shows each connection, and names where it read the label.
- Feature Value to this tool: A label is the text that people read first on a diagram. Today a suggested one is a guess from two names, and the review of the draft says so: a person has to open the code for each line, or trust the guess.
- Current Implementation: The task `suggest-labels` sends a list: for each line its ID, both ends with their names, technologies and code paths, and its own technology (`labelText` in `src/assistant/modelText.ts`). No code and no fact of the scan goes in, although the template has a place for them (the block `evidence-digest`, never filled for this task). So a direct run and a chat app can cite nothing that dp could look up, and the review level of such a label (COD-03, `src/import/review.ts`) stays "unverified". Two exceptions: between two components with mapped code dp itself looks for an import, and one that it finds makes the item "verified", which proves that there is a connection and not that the label fits; and a coding agent that opens the files itself can cite one, which gives "partly verified".
- Proposal: [interpretation] For each line, send the few places that show the connection: the import lines from the code of one end to the code of the other (`ImportReader`), the lines of a config file where the scan found the host or the topic, and the code under the line's own code paths. All of it goes through the file gate and the masking, and through the split into parts that the label list has already. Ask for the file and the lines as evidence, so that the existing checks apply. Validate with the label cases of the evaluation, before and after, and with one project whose right labels a person wrote first.
- Technical Notes:
  - Size: M.
  - Trade-off: the prompt grows with every line, so a long list needs more parts, each with its own preview and cost. Without a scan and without code paths there is nothing to add, and the task stays as it is.
  - Links: COD-02, COD-03, COD-06, COD-13; one of the ways to more right answers before 1.0.0 (OQ-COD-5).
  - Open: whether a label with a line of code beside it may count as more than "partly verified". A line of code shows that two parts are connected, not that the words for it are right.
- Non-Technical Notes: Until then, press **Accept** only on labels you know to be right, or suggest them with your own coding agent, which can read the files.

---

# A46 - Name a line that a diagram only summarises

## A46 - 01

- Status: Proposed, no release version
- Feature Information: BMO can point to a line that a diagram draws for lines further down (a system that uses another one because one of its containers does), and dp takes that as a reference to the lines behind it.
- Feature Value to this tool: What two systems have to do with each other is often what an answer is about. Today a true statement about such a line can be held back, because dp accepts no reference to it.
- Current Implementation: A diagram computes these lines from relationships of lower levels (MOD-08), and stores none of them, so they have no ID. The text of a diagram in a prompt marks such a line with "summarises lower-level relationships" and lists up to 8 IDs of them (`diagramText` in `src/assistant/modelText.ts`). Those IDs are not among the objects of the prompt that can be cited (`diagramIds` and `lineDetails` in `src/assistant/runTask.ts` leave such lines out), because the prompt says nothing else of them. When BMO names one, or makes up an ID for the line, the citation check answers "not in the material sent" (`src/assistant/citations.ts`). In runs of the evaluation and of "Talk it through" models tried it.
- Proposal: [interpretation] Two steps that can be built apart. First, accept a cite of one of the listed IDs as a cite of the line on this diagram, checked against what the prompt says of it: the two ends and the label, and nothing more. The chip then opens the line on the diagram. Second, look at the wording of the prompt, so that a model does not invent an ID where none is given. Validate with a case whose right answer needs such a line, and with a forged ID, which has to stay refused.
- Technical Notes:
  - Size: S to M.
  - Trade-off: a cite of a summary proves less than one of a relationship, because the text behind it is only the two names and a label. The chip should say so. Naming more IDs makes the prompt of a large diagram longer.
  - A change of the text of diagrams changes the prompts and hashes of every task that holds one.
  - Links: COD-10, COD-13, MOD-08; one of the ways to more right answers before 1.0.0 (OQ-COD-5).
  - Open: whether the question of a talk may also be about such a line ("about" takes an element or a relationship of the material).
- Non-Technical Notes: Until then a statement that is held back for this reason stands under the claims without a valid citation, with the reason, and a person can still read it.

---

# A47 - Code, the import review and BMO's runs in a static export

## A47 - 01

- Status: Proposed, no release version
- Feature Information: Three more things that a person can add to a static export by name: `--with code` (the code files that the exported parts point to, so that the code diagrams and the code viewer work there), `--with import-review` (how sure each imported item was, on what evidence, and what a person decided) and `--with bmo-runs` (which runs BMO made for the project, with which model and how they ended).
- Feature Value to this tool: A reviewer or an auditor who cannot run dp could follow a design down to the code, and see how an imported model was checked and where BMO was used.
- Current Implementation: The export takes `--with attachments`, `--with checklist` and `--with metrics` (PRO-18). The three names above are known and refused with "not available yet" (`EXPORT_NOT_YET` in `src/shared/types.ts`); the window of the app does not offer them. They are not there because this data is the team's own work material: source code, answers and notes from an import, and a log with the names of people. An export is made to be passed on, so such data must not go out by accident. The app that builds the snapshot reads no code at all (`noCode` in `src/export/snapshot.ts`), so the code diagrams of an export are empty. The review data is in `architecture/import/reviews/` (`src/import/review.ts`), the record of each direct run in `.dp/bmo/runs/` (`src/assistant/providerBackend.ts`), and the export never reads `.dp/`.
- Proposal: [interpretation] Build the three apart, each as a choice that is off until someone names it. For code: only the files that an exported part names, read through the gate that BMO's file reads use (`src/assistant/fileGate.ts`), listed one by one in the report. For the review: the level and the checks of each item, and no answer of the guided import. For the runs: task, model, date and result, never a prompt or an answer. Validate with an export whose report names every file that leaves, with a planted key in a code file that refuses the export, and with a role that cannot see the part a file belongs to.
- Technical Notes:
  - Size: M for the code, S each for the other two.
  - Trade-off: code makes an export much larger and more sensitive. A folder that is on a web host by mistake then shows the source, not only the picture of it.
  - Links: PRO-18, COD-03, COD-08, SEC-02, SEC-04.
  - Open, and to be decided first: whether the secret check that stops an export is good enough for whole code files, or whether secret values are masked as in BMO's prompts; who may export code (the command reads files, so it asks for no permission today, and the export from the app needs `open` only); how large such an export may be, as a folder and as one file.
- Non-Technical Notes: The owner decided on 2026-12-28 that the three names stay refused and that this is planned work. Until it is built, share code through the repository, whose own access rules hold there.

---

# A48 - Deprecated on lines, and in the coding plan and dp diff

## A48 - 01

- Status: Proposed, no release version
- Feature Information: A line can be marked Deprecated in a draft as an element can, and the coding plan and `dp diff` say what a draft marks.
- Feature Value to this tool: A team that plans to drop a connection, and not yet a box, could say so. A person or a coding agent who builds from the plan, or a reviewer who reads the summary in a pull request, would see what is going away.
- Current Implementation: Only a person, a software system, a container or a component can be marked (DRF-08; `src/core/draftStatus.ts`, `deprecated` in the draft's `draft.json`). The status shows on the diagram, in the Key and in the Status overlay, and Apply offers follow-ups for marked elements. `src/core/codingPlan.ts` and the Markdown of `src/core/cliReports.ts` do not read the marks.
- Proposal: [interpretation] Let a mark name a relationship too, with a follow-up named after both ends. List the marks in the coding plan under a heading of their own, with no step to tick, and add a short section to `dp diff` when the other side is a draft's model. Validate with a role that cannot see one end of a marked line, and with an update from main that removes a marked line.
- Technical Notes:
  - Size: S for the plan, M for lines.
  - `dp diff` compares with a git ref, and main never holds a mark, so where it would find the marks is open.
  - Links: DRF-08, DRF-03, SEC-04.
- Non-Technical Notes: Left out of Wave 38a, which marks elements only.

---

# A49 - A search over every project of a hub

## A49 - 01

- Status: Proposed, no release version
- Feature Information: Ctrl/Cmd+K on the pages of a hub (home, catalog, history) finds elements, diagrams, decisions and notes in every project that the person may open, and says of each result in which project it is.
- Feature Value to this tool: Somebody who knows the name of a service, but not which project holds it, finds it with one search. Today they open one project after the other.
- Current Implementation: The search works inside one project (CAN-14). What it finds at once comes from the state of that project in the browser (`ui/src/common/searchRows.ts`), the rest from `GET /api/find` of that project (`src/server/routes/help.ts`). `GET /api/home/diagrams` already goes through several projects as one person sees each of them (`src/server/routes/hub.ts`, HUB-03). The pages of a hub have no search at all.
- Proposal: [interpretation] A hub route that asks each project the person may open, in the way `GET /api/home/diagrams` does, for names only at first (elements, diagrams, flows, decisions), with a time limit and the best matches of each project. The same search box shows them, one group for each project. Validate with a hub of 20 projects, a person with a different role in each, and a project that cannot be read.
- Technical Notes:
  - Size: M.
  - Trade-off: a search over all projects has to load each of them once, which is slow in a large hub (A18); a stored index would be quicker and would have to be kept up to date.
  - What a role cannot see has to be left out for each project apart (SEC-04), and nothing may say that something was left out in a project the person does not know of.
  - Links: CAN-14, HUB-03, HUB-04, SEC-04, SEC-05, A18.
- Non-Technical Notes: Left out of Wave 38b on purpose: the wave is about one project.

---

# A50 - Signs of dp's own for technologies

## A50 - 01

- Status: Proposed, no release version
- Feature Information: A small sign beside each technology, on a box and in the table **Technologies** of the page Model. dp draws the signs itself, one for each kind of technology: a database, a cache, a queue or stream, a language, a web framework, a protocol, a cloud service and so on. Two databases have the same sign, and the name always stands beside it.
- Feature Value to this tool: On a diagram with many boxes, or in a long table, a person sees which technologies are databases and which are languages before reading a name. It helps most those who do not know every product by its name.
- Current Implementation: A technology is free text, and nothing is drawn for it. A box has a symbol for what kind of box it is (`ARCH_TYPES` in `src/core/modelEdits.ts`, `iconFor` in `ui/src/common/icons.tsx`), whatever its technology says. The page Model counts how many elements and lines have each technology (MOD-22). Three places know some names: which kind of line a technology means (`src/shared/lineKinds.ts`), the languages of files (`src/core/fileTypes.ts`) and the products that the scan recognises (`src/import/knownServices.ts`). No table says of a technology what kind it is.
  Why not the logos of the technologies: Wave 38c planned them, small and in one colour. Of the 26 logos that were looked at on December 30, 2026, the terms of 7 allow that: JavaScript, OpenJDK, Angular, C, Kotlin, Python and Rust. The owners of the other 19 ask for permission first, forbid another colour, or allow only the name.
- Proposal: [interpretation] One table in `src/shared/` from the name of a technology, with its other spellings, to its kind. Only an exact name counts, without regard to capital letters, so that a sign is never a guess; a technology that is not in the table has no sign. About ten signs in `ui/src/common/icons.tsx`, in the colour of the text, so that both themes need nothing more. On a box they stand beside the technology, so they come and go with it (CAN-13). They get rows in the Key and are in a downloaded picture. Validate with the technologies of the demo, a box that has three, one that is in no table, both themes, a picture, and a screen reader, which hears the name and not the sign.
- Technical Notes:
  - Size: S.
  - Trade-off: a sign for a kind says less than a logo that a person knows. For a box that is drawn as a database already, the sign of its technology says the same thing twice.
  - Open, and to be decided first: whether the owner wants these signs, the 7 logos that are allowed, or names only, as today; whether a sign is left out where the symbol of the box says the same; how many signs a box with several technologies has.
  - Links: MOD-15, MOD-22, CAN-13, PRO-01, PRO-25.
- Non-Technical Notes: Comes from Wave 38c, which left the logos out ([wave file](waves/wave-38-ui-revamp.md)). The owner has not decided yet. Nothing is added to the model: a technology stays the text that people type.
