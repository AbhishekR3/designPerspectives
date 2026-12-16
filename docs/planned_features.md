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
| PRO - Project, releases and sharing     | Sharing                            | A9, A26                        |
| PRO - Project, releases and sharing     | Scope beyond software architecture | A19                            |
| PRO - Project, releases and sharing     | How dp is delivered                | A21, A33                       |
| MOD - Model and diagrams                | Model structure                    | A10                            |
| CAN - Canvas, editing and layout        | Colour and overlays                | A23                            |
| SEC - Security, sign-in and permissions | Sign-in and permissions            | A5 (in Wave 26), A6            |
| SEC - Security, sign-in and permissions | Secrets                            | A7                             |
| REC - Collaboration and records         | Comments                           | A12, A13                       |
| REC - Collaboration and records         | Decisions                          | A25                            |
| REC - Collaboration and records         | Working together                   | A6 (A17 merged)                |
| HUB - Hub, home and catalog             | Projects                           | A3, A14                        |
| HUB - Hub, home and catalog             | Scale and records                  | A18, A27                       |
| COD - Code import, code reading and BMO | BMO                                | A2, A4, A29, A31               |
| COD - Code import, code reading and BMO | Code reading                       | A11, A28, A30                  |
| COD - Code import, code reading and BMO | Import                             | A20                            |
| RUN - Runtime and System Testing        | System Testing                     | A15, A22, A24 (A8 is obsolete) |
| RUN - Runtime and System Testing        | Observed behaviour                 | A16, A32                       |
| DRF - Drafts, compare and history       | none yet                           |                                |

---

# A1 - Live connections to other tools

## A1 - 01

- Status: Moved to the ideas list (not planned)
- Feature Information: Findings, tickets and cloud inventory live in other tools; showing their live state on the architecture is an idea, not a planned feature.
- Non-Technical Notes: In 1.0.0 the only connected services are LLM providers (BMO) and git hosting. Linked work is not part of 1.0.0. This number is kept so that other entries keep their ids.

---

# A2 - BMO on by default, with handoff for all tasks

## A2 - 01

- Status: Proposed, scheduled: the default flips in the code batch before the waves, after Wave 23 seals credentials; the ask-on-use behaviour, handoff for every task including chat, the paste box and the `command` backend are [Wave 25](waves/wave-25-bmo-own-subscription.md). Nothing is left to do here once those are built.
- Feature Information: BMO, the assistant, is on from the start, with `handoff` as the default backend, so that nothing is sent without a connected LLM and a previewed hash. dp asks for an LLM only when a feature that needs one is used, and shows a quiet line on the home page ("BMO has no LLM yet: Connect"); there is no dialog, and "Not now" is remembered per machine. Every task, text tasks and chat included, can run through the person's own agent or chat: dp writes the prompt to a file (one question per file, earlier turns included), the agent answers, and dp reads the answer back, checks it and shows it. A status says which route is ready (`direct`, `handoff` or `none`). The setting is relabelled "Use an LLM" (COD-10).
- Feature Value to this tool: BMO is a fundamental part of dp, so it should work from the first run. People who have an LLM subscription but no API credits can use it.
- Current Implementation: Partly. The handoff route exists for import tasks only, and BMO is off by default.
  - `DEFAULT_SETTINGS.enabled` is `false` (`src/assistant/settings.ts`). The default backend is `handoff`.
  - `canRun` also refuses when the backend is not `direct`. With the default settings the in-app buttons open an explanation instead of running, so turning `enabled` on alone would not help someone with no API key.
  - `HANDOFF_TASKS` has three import tasks: `import-level`, `describe-to-model`, `suggest-labels` (`src/assistant/importTasks.ts`). The text tasks (explain, challenge, ask, draft summary, decision from draft) have no handoff route.
  - COD-10 defines `enabled` as "Use an LLM" with a deterministic BMO that answers commands from the model (`find`, `help`, `show`, `notes`, `decisions about`). The planned `dp find`, `dp help` and `dp context` do not exist yet.
  - Guarantees that exist: the server builds every prompt and picks every file; a run needs the hash of a preview; the CLI sends nothing without `--yes-send`; secrets are masked; cloud providers are pinned to their hosts; the settings file is outside git and readable only by the account that runs dp; the handoff backend calls no model.
- Proposal: [interpretation]
  1. Default to enabled while `backend` stays `handoff` (before the waves, after Wave 23).
  2. Add a route status (`direct`, `handoff` or `none`) so the UI can say "ready through your own agent" instead of "cannot run", and ask for an LLM on use (Wave 25).
  3. Add handoff for the text tasks and chat: the prompt goes to a file, the person's own agent answers, and the answer is read back, checked by the task's validator and the hash in the manifest, and shown (a text answer is shown, not stored). A paste box checks a pasted reply; a "copy the one line" button gives the agent its instruction. A `command` backend, where dp runs the person's own agent program (arguments only, no shell, never built from model text, set by a person with the `bmo.settings` permission), comes after the file route is proven.
  4. Relabel the setting as in COD-10.

  Validate with the unit and browser tests updated to the new default, plus one real handoff round trip.

- Technical Notes:
  - Size: M to L.
  - Links: PRO-01, COD-02, COD-03, COD-08, COD-09, COD-10, COD-11.
  - Places that assume "off by default" (so the change can find them): `README.md`, `.claude/CLAUDE.md`, `docs/CHANGELOG.md`, `demo/README.md`; unit tests `bmo-settings`, `bmo-api`, `cli-bmo` and `bmo-direct`; browser tests `bmo.spec.ts` and `import.spec.ts`.
  - Trade-offs: a subscription user with no API credits gets a working BMO. A "ready" label for a route that needs a copy-and-paste step may mislead. Text answers through a file are slower than a direct call.
- Non-Technical Notes: See A4 for the second half of the subscription work. An MCP server is not planned for 1.0.0.

---

# A3 - Removing a project from a hub

## A3 - 01

- Status: Proposed, fully scheduled in [Wave 24](waves/wave-24-remove-project-from-hub.md). Remove from the hub, plus an optional, separately confirmed step that also deletes the files.
- Feature Information: A Remove action on the home-page project cards. Two confirmations: "Remove from this hub", then, separately, "also delete the files", which names the folder. Behind it, `Hub.removeProject(id, {deleteFolder})` and `DELETE /api/hub/projects/:id` for architects.
- Feature Value to this tool: A new hub includes the demo project (HUB-05). A person must be able to remove it, or any other project, without editing `hub.json` by hand.
- Current Implementation: None for removal; adding exists.
  - `initHub` adds the demo project to a new hub (`src/server/hub.ts`, lines 172 to 193). A single-project `dp serve` starts empty unless `--demo` is given (`src/cli.ts`; HUB-01).
  - There is no `Hub` method, route, button or command that removes a project. HUB-05 says the project "can be removed by hand from `hub.json`".
  - Adding a project is `Hub.addProject` and `POST /api/hub/projects`. The new-project dialog already offers "Demo bank" as a template, so a removed demo can be added again.
  - The hub keeps one app per project (`apps` in `src/server/hub.ts`), each with a System Testing session that must be closed.
- Proposal: [interpretation]
  - `Hub.removeProject(id, {deleteFolder})`: refuse the shared catalog and an unknown id; close the project's app and testing session; drop its sync keys; rewrite `hub.json` (`writeHubFile`).
  - `DELETE /api/hub/projects/:id` for architects, registered in `src/server/auth.ts`.
  - The two-step confirmation in `ui/src/pages/HomePage.tsx` (the `confirmDialog` pattern).
  - Guards for deleting files: the whole folder only for a project dp created inside the hub (a "made by dp" flag in `hub.json`); otherwise only `architecture/`, `.dp/` and a `.git` dp created; the dialog lists every path; never follow a symlink.
  - Tests: remove, remove with files, catalog refused, a folder outside the hub kept, an unknown id, and viewers and engineers refused.
- Technical Notes:
  - Size: M.
  - Links: HUB-01, HUB-04, HUB-05, HUB-07. A new decision would amend HUB-05.
  - Trade-offs: unlisting is safe and reversible; deleting files is not, so it is a separate step. A removed project's entries in the users file and in `.dp/bmo.json` (`projects`) are either left (harmless, stale) or cleaned (more code).
- Non-Technical Notes: Open: what to do with those stale entries; whether a single-project server should offer the demo from its home page.

---

# A4 - Using an LLM subscription (copying between dp and a chat app)

## A4 - 01

- Status: Proposed. The copy button, single-block answers, the paste box and the numbered parts are scheduled in [Wave 25](waves/wave-25-bmo-own-subscription.md) and [Wave 33](waves/wave-33-bmo-in-pieces.md); the smaller import for chat-only users has no wave.
- Feature Information: Make it comfortable to use a paid LLM app (the Claude or OpenAI app or web page) as the model behind dp, with the person as the go-between and the text moved back and forth with as little effort as possible. Parts: one copy button for one block with the size shown against a limit the person can set; a prompt that asks for the answer in a single fenced block; a large prompt split into numbered parts that each fit; a paste box that checks the reply at once and says exactly what is wrong, so the person can paste that message back to the chat; dp remembers the chat app the person uses so the instructions match it; a smaller import for chat-only users (paste the digest, get the import file back in one reply). The limit shown against the copy button is the context window of the model (a typed value wins, else a local runtime reports it, else a short shipped table, else "limit not set").
- Feature Value to this tool: Many people pay for an LLM app but not for API credits. They can use their own subscription with dp.
- Current Implementation: The file route works for agents that can read and write files; the chat route does not exist.
  - The handoff writes `prompt.md`, `evidence-digest.md`, `schema.json`, `intake.json` and `feedback.json` to `architecture/import/handoff/` and expects `result.json` back. The person gives their agent one line: "Read `architecture/import/handoff/prompt.md` and follow it; write the result to `architecture/import/handoff/result.json`." That assumes an agent that can read and write files.
  - A result is refused if its manifest hash does not match the prompt that was shown.
  - The smaller import for chat-only users is not built.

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
  - Context limits are decided (COD-08; Waves 14a and 33): the window is the one the person types, else the one a local runtime reports, else the one in a shipped table of known models, else "limit not set" with a warning; a known window is a limit (a larger request is refused, naming the window, the estimate and what to narrow) and sets the digest budget, with the pass budget as a ceiling. A chat app is the same case: the copy-button limit is the same number.
  - Open: whether the file route and the chat route share one prompt; how to keep a long import interview going across several replies.
- Non-Technical Notes: People should be comfortable using their own subscription. A chat app's size limit is not known to dp, so it is the number the person types.

---

# A5 - Manage users and roles from the UI

## A5 - 01

- Status: Replaced: fully scheduled in [Wave 26](waves/wave-26-permissions-and-roles.md), "People and permissions" (a People tab, a Roles tab with presets, roles defined per project, and a check of what a person can do). Nothing is left here.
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

- Status: Accepted, not built; scheduled in [Wave 23](waves/wave-23-sealed-credentials.md) (SEC-07)
- Feature Information: Every saved secret is sealed with a key, with no setup step. The key comes from `DP_SECRET_KEY`, else from a key file dp creates (32 random bytes, mode 0600, in a mode 0700 folder under `$XDG_CONFIG_HOME/dp/` or `~/.config/dp/`; never in a project or hub folder). Saving is refused, with the reason, when neither source works; there is never a fallback to plain text. Existing plain values are sealed the first time a writable server or a `dp credentials` command opens the store, and `dp credentials seal` does it on request; `dp check` and the page warn until then.
- Feature Value to this tool: Two features keep secrets in the credentials store: BMO's provider keys and, from Wave 17c, a git token. Without `DP_SECRET_KEY` the values sit in `.dp/credentials.json` as plain text (mode 0600). Credentials should be saved in the tool, encrypted and secure, without a setup step.
- Current Implementation: The encryption exists but is optional.
  - `src/core/credentials.ts`: AES-256-GCM, a key from scrypt with a fresh salt per value, name and provider as associated data; `seal` and `open`. The store takes the secret as a constructor argument, defaulting to `process.env.DP_SECRET_KEY`; with none, `stored()` writes the value as plain text.
  - Places that build the store from the variable: `src/server/routeContext.ts:384`, `src/server/hub.ts:216`, `src/server/routes/hub.ts:210`, `src/cli.ts:655`.
  - The list carries `encryptsNew` (`src/shared/types.ts`, near line 1290) and the page and `dp credentials list` say the values are not encrypted when it is false (`src/cli.ts:300`).
  - A value sealed with another key shows as `locked`; a masked hint (the last four characters of a value of 12 or more) is stored in plain text beside the value. The hint is dropped.
  - Documented in `README.md` (lines 222, 272), `docs/CONTRIBUTING.md` (security model), `.claude/CLAUDE.md` and the manual test plan (MT-DRAFT-163, MT-DRAFT-181, gap G-36).
- Proposal: [interpretation] One small change in `credentials.ts` (a `KeySource` with the two routes, injected for tests) and the call sites above; `encryptsNew` goes away and a new `plainValues` count takes its place. Build it before the first real provider call is made (manual test plan U1), so the first key ever saved is already sealed. Validate with tests that pass the key or the key file's path, so none touches a real home folder: a new key, a missing folder, a read-only folder, an old plain file, another key (locked), and file modes. Change the documents above in the same commit.
- Technical Notes:
  - Size: S to M.
  - Links: SEC-06, SEC-07; manual test plan section 29 (U1).
  - Trade-offs: the key file is on the same machine as the values, so this protects against the folder leaving the machine (a commit, a zip, a backup elsewhere), not against someone on the account; `DP_SECRET_KEY` from a secret manager is the stronger setting. Losing the key file locks every value. An operating-system keychain is better protection and needs per-system code; it can be a third key source later.
  - Decided: the four-character hint is dropped; there is no `rekey`. Backup is one passphrase-protected bundle (the key, the sealed values and BMO's settings file) made by `dp credentials backup --to PATH` and read by `dp credentials restore`, with a button on the Credentials page; it is refused inside a project, a hub or a git working tree. An operating-system keychain is an idea.
- Non-Technical Notes: Built before any real provider call is made, and before BMO is switched on by default.

---

# A8 - System Testing switch (obsolete)

## A8 - 01

- Status: Obsolete. System Testing is on by default as basic testing of calls between services ([Wave 29](waves/wave-29-system-testing-basic.md)); there is no `--testing` flag and no `--with-system` flag. `dp serve --demo` keeps starting the five demo services.
- Non-Technical Notes: This number is kept so that other entries keep their ids. Basic trace files are in 1.0.0 as part of System Testing's screens (RUN-03).

---

# A9 - Export a whole hub as one static site

## A9 - 01

- Status: Proposed
- Feature Information: One run of the static export writes a site for a hub: an index page that lists the projects the person chose, and one read-only snapshot per project, each made the way PRO-18 makes a project export.
- Feature Value to this tool: A team with several projects shares them as one site instead of one export per project.
- Current Implementation: None. The project export (PRO-18) is planned as Wave 21 and holds one project. A hub has a home page and a shared catalog (`GET /api/home`, `/api/catalog`), and each project has its own roles (HUB-07, SEC-05).
- Proposal: [interpretation] After Wave 21 (one project per export; a project with hiding rules needs `--as ROLE`), run the project export once per project the person names; write a static index page; never include a project that was not named; one review report that lists every project. Validate: a hub of three projects exported with two named shows no trace of the third; two runs give the same bytes.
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
  - Links: MOD-02, Wave 8 (rules and presets can use groups), Wave 19 (lenses and hiding by tag).
  - Structurizr's `group` is a plain string and cannot carry tags.
- Non-Technical Notes: Several memberships inside one dimension are not planned; if a real model needs them, the colouring rule for an element in two places must be decided first.

---

# A11 - Architecture drift detection

## A11 - 01

- Status: Proposed, builds on the findings of [Wave 6](waves/wave-06-findings.md)
- Feature Information: dp compares the model with the code and says where they differ in either direction: a component whose code paths are gone, code no component maps, a relationship with no import behind it, an import with no relationship. Each result is found, not found or not checkable (with the reason), and a person can acknowledge it. A "update the model from code" action writes an ordinary import file from the findings the person picks, so it ends in a draft.
- Feature Value to this tool: A team can see when the model has stopped matching the code, without reading both.
- Current Implementation: Partly. `dp check` warns about missing code paths and unmapped code (`src/import/unmappedCode.ts`, used in `src/core/cliReports.ts`). Imports are read for Python and JS/TS only (`src/core/codeMap.ts`). The import file, its checks, the importer and the review already turn a change into a draft (`src/import/`). Missing: a compare step in both directions, the found / not found / not checkable result, `dp drift`, a Drift page, a CI example. Wave 6 builds the Finding shape and acknowledgements (`dp.acks`) and two finding kinds (broken connections, structural bottleneck candidates); drift results would be more finding kinds on the same shape.
- Proposal: [interpretation] Build on the findings of Wave 6: each difference is a finding with its own kind. Compare the model's relationships and component paths with the imports the code reader finds (COD-06; Wave 5 replaces both readers with one pattern table); report each difference as a finding; offer a fix through the import review; add `dp drift [--ref REF] [--fail-on new|any]` and a CI example that fails on new unacknowledged findings. A container-to-container line is found only when a config host points at the other's service name, otherwise not checkable; an external system with no evidence is never "missing". Validate on the demo and on two real repositories.
- Technical Notes:
  - Size: L.
  - Depends on Wave 5 (reader) and Wave 6 (findings). A pattern reader is approximate, so every "in the code, not in the model" result is a hint, not a fact.
  - Links: COD-05, COD-06, `docs/import-design.md`.
- Non-Technical Notes: Open: whether drift limited to what the reader can see is worth building, or whether it waits for another way of seeing connections (the person's interview answers, BMO's cited statements). Data drift (a schema or data that changes under its readers) is a different thing and not part of this entry.

---

# A12 - Mentions in comments

## A12 - 01

- Status: Proposed
- Feature Information: Mention a person in a comment (`@name`) so they are told. A mention names a user of the project; the person is told in the bell and can open the thread.
- Feature Value to this tool: A question on an object reaches the person who can answer it.
- Current Implementation: Not built. The bell lists load errors, drafts behind main, decisions that need a look and BMO questions; comments are not listed (`ui/src/App.tsx`, the `standing` list). Threads are kept by `src/core/comments.ts` (REC-01).
- Proposal: [interpretation] Mentions need a list of people: with sign-in on, the users file; with sign-in off, none. A thread keeps the mentioned names; the bell lists threads that mention the signed-in person and were added since they last looked (stored in the browser). Validate with unit tests of the parser and a browser test with two users.
- Technical Notes:
  - Size: M.
  - Depends on notifications of new comments (REC-01, not built).
- Non-Technical Notes: Works only with sign-in on.

---

# A13 - Turn an idea into a draft

## A13 - 01

- Status: Proposed
- Feature Information: "Start a draft from this idea" on an idea thread creates a draft named after the thread, puts the thread's text in the draft's description and links the two, with no LLM. Later, "Ask BMO to draft this" proposes the change in that draft (preview first).
- Feature Value to this tool: An idea becomes a reviewable change without retyping it.
- Current Implementation: Not built. Ideas are threads (REC-01); drafts are made by hand and hold a title and a description (`Drafts.create` in `src/core/drafts.ts`). BMO reads comments only after Wave 2.
- Proposal: [interpretation] Step 1, no LLM: create the draft and link both ways. Step 2, after Wave 2: "Ask BMO to draft this" uses the normal preview, hash and checked answer; the answer is a draft, never main.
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
- Current Implementation: Parts only. The "How do you want to start?" step of the New project dialog (from code with an LLM, from code without one, by hand, by hand with LLM help, the demo, a copy of another project) is built in Waves 15 and 24 and is not the wizard. New project (Blank, Demo, Adopt an existing folder) and the empty-landscape card exist (`ui/src/pages/HomePage.tsx`, `ui/src/common/EmptyState.tsx`); BMO setup is on the Credentials page (`ui/src/pages/BmoSettings.tsx`); nothing asks for an LLM at start.
- Proposal: [interpretation] Build after BMO is on by default (A2) and the start step exists, so the wizard only links existing steps. Validate with a browser test of a clean install taking each path, including "skip the LLM".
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
- Current Implementation: dp reads OpenTelemetry trace files and lays one trace over the model (`src/core/traces.ts`, `src/server/routes/traces.ts`, `ui/src/testing/TraceView.tsx`). The anti-patterns dp finds from the model and code (reference library, rules, BMO review) are separate (Waves 3, 8, 11). Nothing analyses many traces (see A32). Nothing is collected live.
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
- Current Implementation: Partly, for data and security only as hints. A shared catalog with data readers and writers (`src/core/catalog.ts`, `ui/src/panels/DataSections.tsx`), a sensitive-data marker and characteristics per object (`dp.sensitive`, `dp.characteristics` in `src/core/modelEdits.ts`), and a Security lens planned in Wave 19. Missing: deployment diagrams, infrastructure nodes, a risk model (risk per part and characteristic, an assessment grid, private scoring), data lineage beyond the catalog.
- Proposal: [interpretation] Take one area at a time after 1.0.0, each as a new set of diagram kinds and checks on the same model; start with the area users ask for first. Validate with a demo model for each.
- Technical Notes:
  - Size: L per area.
  - Links: `docs/product-vision.md` (scope), Wave 19.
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

- Status: Proposed
- Feature Information: A light colour scheme next to the dark one, with exports in the chosen scheme.
- Feature Value to this tool: Readers who work in bright rooms or print diagrams get a readable scheme; the static export looks the same as the page.
- Current Implementation: None. The UI is dark only (MOD-14; `color-scheme: dark` in `ui/src/styles/tokens.css`); exports have a dark background. The colours are variables in `tokens.css`; some are set by hand (`RATING_COLORS` in `ui/src/colourOverlays.ts`).
- Proposal: [interpretation] Move every colour to the tokens, add a light set, switch by a user setting and `prefers-color-scheme`, and give exports a scheme choice. Validate with the accessibility audit of Wave 28b in both schemes.
- Technical Notes:
  - Size: M.
  - Hand-set colours and the overlay palettes need contrast checks on both backgrounds.
- Non-Technical Notes: Not part of 1.0.0.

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
- Current Implementation: Error lines carry the project id and the user, and `dp serve --log-requests` writes one line per request to standard error (Wave 27). Git history records model changes. There is no audit file.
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
- Current Implementation: Wave 7 computes model metrics (coupling, instability, cycles) and a brownfield view from scan facts, and shows a Metrics page. Cohesion within a class is not computed: it needs a parser dependency that is not in 1.0.0. No report reader exists.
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
- Current Implementation: BMO reads comments whose author may edit the project; other threads only when a person picks them (REC-03). Every block is labelled, cited and shown in the preview; text is not vetted and BMO treats it as data (COD-11).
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
- Current Implementation: `check-decisions` (Wave 11) reads the model and the code only. System Testing keeps a run log in memory (RUN-06).
- Proposal: [interpretation] Offer the run log's call list (method, path, relationship, status; no bodies) as one more labelled block, "observed", in the preview. Validate with a decision that the log contradicts.
- Technical Notes:
  - Size: S to M.
  - Links: RUN-06, REC-04, Wave 11.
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
- Current Implementation: dp supports macOS and Linux only (STK-01). The Windows branches were removed (the browser opener in `src/cli.ts`, the shell flag in `scripts/ci-local.ts`, the Windows guards in `tests/unit/auth.test.ts`). The file opener of Wave 16 uses `open` and `xdg-open` only. The key file sits under `$XDG_CONFIG_HOME/dp/` or `~/.config/dp/` (SEC-07).
- Proposal: [interpretation] Add Windows paths and line endings, a browser opener, a key folder under the user's application data, the file opener (with its never list tested), and a Windows runner in CI. Validate with one run of `dp serve --demo` and the manual test plan on a Windows machine.
- Technical Notes:
  - Size: M to L.
  - Links: STK-01, SEC-03, SEC-07.
  - Open: a Windows machine or CI runner is needed.
- Non-Technical Notes: Until then, Windows users run dp in a Linux environment on their machine.
