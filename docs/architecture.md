# designPerspectives architecture overview (draft)

> **Draft, written from .claude/CLAUDE.md and the source tree on 2026-11-20. Not generated from a dP model. Check against the code.**
>
> A real dP model of this repository does not exist yet. This page is a hand-written sketch for new contributors, for the owner to correct. Facts come from `.claude/CLAUDE.md`, the folder listing and the top comments of `src/cli.ts`, `src/server/app.ts`, `src/server/hub.ts` and `src/core/project.ts`. Anything not confirmed is marked "(unconfirmed)".
>
> **Checked 2026-11-20 against the source for five items that were unconfirmed** (where `users.json` and `credentials.json` live, the order of steps in `Project.edit`, how the CLI reaches the model, two UI files, the `--hub` flag). Each is now stated as fact with its file. What is still unconfirmed is listed in section 6. The release checklist ([release-1.0.0-checklist.md](release-1.0.0-checklist.md), section 8) requires this page to be brought up to date again before 1.0.0, because the planned waves add folders, routes and containers.
>
> Diagram syntax: levels 1 and 2 use Mermaid's C4 syntax (`C4Context`, `C4Container`), which is experimental and may render differently between Mermaid versions. Level 3 uses a plain `flowchart LR`, because it needs more boxes than the C4 syntax lays out well.

dP is an MIT-licensed, model-based C4 architecture tool. One model (a Structurizr workspace on disk) feeds every diagram, and lenses present the same model differently per audience. Everything is TypeScript.

## 1. Context

Who uses dP and which outside things it touches. Every outside link is optional: dP runs with only a model folder.

```mermaid
C4Context
  title dp in its surroundings (draft)
  Person(architect, "Software architect", "Edits the model, applies drafts, changes settings")
  Person(engineer, "Engineer", "Reads diagrams, proposes drafts")
  Person(viewer, "Viewer", "Reads diagrams (viewer role)")
  System(dp, "designPerspectives (dp)", "Model-based C4 tool: server, CLI and browser UI")
  System_Ext(git, "Git", "History of the model and code; commits and pushes on request")
  System_Ext(code, "Code folder", "The user's own source code, read only")
  System_Ext(llm, "LLM providers", "Claude API, OpenAI API, Ollama, OpenAI-compatible servers")
  System_Ext(agent, "User's coding agent", "Reads a handoff folder, or asks dp over MCP; dp calls no model for it")
  System_Ext(ci, "CI", "Runs dp check and dp diff")
  Rel(architect, dp, "Uses")
  Rel(engineer, dp, "Uses")
  Rel(viewer, dp, "Uses")
  Rel(dp, git, "Reads history, commits the model, pushes", "git CLI")
  Rel(dp, code, "Scans and maps code")
  Rel(dp, llm, "Sends a previewed prompt (BMO)", "HTTPS fetch")
  Rel(dp, agent, "Writes handoff prompt", "files")
  Rel(agent, dp, "Reads the model, proposes drafts", "dp mcp, standard input and output")
  Rel(ci, dp, "Runs checks", "dp check, dp diff")
```

Notes:

- Git is read through `src/core/git.ts` (the git CLI, DRF-05). dP writes to it to commit `architecture/`, when a person asks or when a draft is applied with that setting on (`src/core/gitCommit.ts`), and to set the address of the remote and push to it when a person asks (`src/core/gitPush.ts`, `gitRemote.ts`; DRF-07). It never forces and never pulls. The CI pipeline of dP itself is GitLab; the CI box above is any CI that runs `dp check` or `dp diff`.
- LLM calls happen only through BMO, which is on by default with the handoff backend (PRO-01). The preview shows the exact prompt and its hash; a run is refused unless the hash matches.
- A person's coding agent can ask dP by itself through `dp mcp` (PRO-12). dP calls no LLM for that; what the agent reads goes to the LLM of its own app, once a person has allowed it on this computer.

## 2. Containers

The deployable and storable parts. The server and the CLI share one TypeScript code base in `src/`; the UI is a separate package in `ui/`.

```mermaid
C4Container
  title dp containers (draft)
  Person(user, "Architect / Engineer / Viewer")
  System_Boundary(dpb, "designPerspectives") {
    Container(cli, "dp CLI", "TypeScript, commander", "init, serve, mcp, check, diff, plan, scan, import, bmo, credentials, users")
    Container(server, "Server", "TypeScript, Hono, Node 20.11+", "JSON API, hub of projects, sign-in, serves the UI; binds 127.0.0.1 by default")
    Container(ui, "Browser UI", "React 19, @xyflow/react, elkjs", "Built into static/ and served by the server")
    Container(imp, "Code import", "TypeScript, src/import/", "Scan, analysis, checks, importer, review; ends in a draft")
    Container(bmo, "BMO assistant", "TypeScript, src/assistant/", "Optional; prompts, redaction, handoff or provider call")
    Container(demo, "Demo system", "TypeScript, src/demo/", "Five tiny HTTP services on ports 4200-4204, started by dp serve --demo")
    ContainerDb(files, "Model files", "JSON and Markdown on disk", "architecture/: workspace.json, designperspectives.json, decisions/, comments/, checklist/, import/, drafts/")
  }
  System_Ext(ext, "Git, code folder, LLM providers")
  Rel(user, ui, "Uses", "browser")
  Rel(user, cli, "Runs")
  Rel(ui, server, "Calls", "HTTP /api, JSON")
  Rel(cli, server, "Starts (dp serve), or runs in process (dp mcp, dp export html)")
  Rel(cli, files, "Reads and writes (check, diff, scan, import)")
  Rel(server, files, "Reads and writes atomically")
  Rel(server, imp, "Import routes")
  Rel(server, bmo, "BMO routes")
  Rel(server, demo, "Routes intercepted calls to it")
  Rel(server, ext, "Reads or calls")
```

Technologies from the sources: TypeScript throughout, Hono (server), commander (CLI), React 19 + @xyflow/react + elkjs (UI, Vite build to `static/`), Vitest (unit, API and CLI tests, `tests/unit/`), Playwright (browser tests, `tests/browser/`), ESLint and Prettier (config in `config/`), GitLab CI.

Other container-level facts:

- `static/` (built UI) is committed and shipped in the npm package; `dist/` (compiled server and CLI) is not committed.
- `.dp/` holds machine-local settings outside the model, git-ignored: `bmo.json`, `testing.json`, `testing-log.jsonl` (only when switched on), `users.json` (`<project>/.dp/users.json`, `src/core/users.ts`), `roles-accepted.json` (the role definitions dP acts on, `src/core/roles.ts`) and `credentials.json` (`<hub or project>/.dp/credentials.json`, mode 0600, `src/core/credentials.ts`). `index/` in it is the word index that `dp find` and BMO's prompts store (`src/assistant/retrieval/`, COD-19), `lock/` the lock of a save (`src/core/modelLock.ts`), and `trash/` the copies for undoing an apply and for what a coding agent changed in a draft (`src/core/recovery.ts`, `draftCopies.ts`).
- A hub (`dp serve --hub DIR`) serves several project folders from one server, with a shared catalog and one sign-in (HUB-04).
- Three commands build the server app (`buildApp` or, with `--hub`, `createHubApp`): `dp serve` (`src/cli.ts`), and in their own process, with no port, `dp mcp` (`src/mcp/desk.ts`) and `dp export html` (`src/export/snapshot.ts`). The other commands import `core/`, `import/` and `assistant/` directly and read or write the files themselves. No command calls the server over HTTP.

## 3. Components of the backend

Folders under `src/`. Arrows mean "uses". The server never edits the model directly; it calls `core`.

```mermaid
flowchart LR
  cli["cli.ts<br/>commander, entrypoint dp"]
  mcp["src/mcp<br/>dp mcp: tools for a coding agent"]
  subgraph server["src/server"]
    app["app.ts, hub.ts<br/>createApp / createHubApp, error mapping"]
    ctx["routeContext.ts<br/>shared Ctx, per-request model version"]
    routes["routes/*<br/>one register-Area per area"]
    prot["requestProtection.ts, auth.ts, agentAuth.ts<br/>headers, Host checks, sign-in, roles, an agent's routes"]
    test["interceptProxy.ts, testSession.ts,<br/>keptMessage.ts, testingLog.ts<br/>System Testing, RUN-06"]
  end
  subgraph core["src/core"]
    proj["project.ts<br/>Project: load, edit, undo/redo"]
    edits["modelEdits.ts<br/>all model rules"]
    ws["workspace.ts, designPerspectivesFile.ts<br/>file formats"]
    dg["diagrams.ts, flows.ts, connectors.ts<br/>what each diagram shows"]
    dr["drafts, diff, merge, modelUnits, codingPlan, git,<br/>batchEdit, agentChanges<br/>planned change"]
    misc["decisions, checklist, catalog, targets, traces, codeMap, history<br/>other model areas"]
  end
  imp["src/import<br/>code import"]
  bmo["src/assistant<br/>BMO"]
  shared["src/shared<br/>API types, no Node/DOM"]
  cli --> app
  cli --> mcp --> app
  cli --> core
  app --> ctx --> routes --> proj
  app --> prot
  routes --> test
  routes --> imp
  routes --> bmo
  proj --> edits --> ws
  proj --> dg
  routes --> dr
  routes --> misc
  imp --> edits
  imp --> bmo
  bmo --> imp
  routes -. types .-> shared
```

One sentence each, from CLAUDE.md:

- **core/workspace.ts, designPerspectivesFile.ts**: read, check and write the Structurizr file format with stable key order, and the sidecar (tag groups, lenses, characteristics, cost, styles, layouts, rules).
- **core/modelEdits.ts**: all edits go through here; it is the single home of model rules, and errors are `ModelError` (HTTP 422).
- **core/project.ts**: `Project` loads the files, reloads when they change on disk, runs `edit()` on a copy, syncs views and flows, validates and writes atomically, with undo/redo.
- **core/diagrams.ts**: computes what each diagram shows from the model; higher levels show derived edges.
- **core/drafts.ts, diff.ts, merge.ts, modelUnits.ts, codingPlan.ts, git.ts**: planned change; a draft is a copy of the model under `architecture/drafts/<id>/`, compared with `ChangeSet` and applied by three-way merge.
- **core/batch.ts, batchEdit.ts, intoView.ts**: a list of changes as one edit: read strictly, run through `modelEdits.ts`, all or nothing, with an answer that says what went along; for an agent only in a draft, and refused when it would show people what their role cannot see. `server/routes/edits.ts` holds the route.
- **core/draftCopies.ts, agentStep.ts, agentChanges.ts, takeOut.ts**: what a coding agent changed in a draft: the copies from before and after it, the mark in `draft.json`, the list of its changes, taking single ones out, and putting the draft back.
- **core/modelLock.ts**: one save at a time in a project, whichever dP process makes it.
- **core/gitCommit.ts, gitPlace.ts, commitFiles.ts, commitMessage.ts, commitSetting.ts, gitNewCommit.ts, gitPrograms.ts, gitSubmodules.ts, gitWriteRun.ts, gitIndex.ts**: the commit of the model folder: where the repository is, which files changed, the message, the setting to commit on apply, the OK for the programs a repository names, keeping git out of submodules, knowing its own new commit, the one place git is started to change a repository, and putting the index back after a failed commit; `server/routes/commit.ts` holds the routes.
- **core/gitPush.ts, gitRemote.ts, gitConnect.ts, gitTokenRun.ts, gitSaid.ts**: the push: what would go and the push itself, the accepted and proposed address of the remote, how git signs in and what a remote's no means, handing a saved token to git over a pipe, and showing what git printed; `server/routes/push.ts` holds the routes.
- **core/codeFolder.ts, codeFolderRecord.ts, ownRepository.ts, newProjectFiles.ts**: the code folder of a hub project (which folders are refused, the record on this computer) and a git repository of a project's own (how it is made, when a removal takes it).
- **core/notices.ts**: "since you looked": what is new to a person (comments by others, a draft someone changed or that is behind main, a decision that needs a look, open BMO questions), computed on each request from what is on disk; `NOTICE_SOURCES` lists the kinds. The server keeps no record of who read what: the browser does.
- **shared/rules.ts, core/rules/, core/findings.ts, core/findingChecks.ts**: the one table of rules and presets, the checks behind them, and the findings they give for `dp check`, the Findings page, the home page and the export; `core/rulesData.ts` reads which of them a project runs from the sidecar.
- **core/designReview.ts**: design reviews by hand, whose rows are checklist items.
- **core/visibility.ts, visibleModel.ts, visibleEdit.ts, seenDrafts.ts**: what a role cannot see (SEC-04): which parts of a version its "Cannot see" list hides, the read-only version without them that a route gets, how an edit of that version is carried into the real model or refused, and the same for drafts.
- **core/decisions.ts, checklist.ts, catalog.ts, targets.ts, traces.ts, codeMap.ts, history.ts**: decision records, the checklist, the shared catalog, `holderOf` (the object a target names), OpenTelemetry traces, the code level and git history with model diffs.
- **core/codeReader.ts, codeMask.ts, codeResolve.ts, importReader.ts, languagePacks/**: imports and definitions found by pattern, the same reader for every language.
- **server/app.ts**: builds the shared context, installs middleware, mounts route modules in a fixed order and maps errors to responses.
- **server/hub.ts**: a hub of projects; builds each project's app lazily and passes `/api/*` to the project named by `X-DP-Project`. `core/hubFolders.ts` lists the folders a new project can start in and what a folder's own `.dp/` brings.
- **server/routeContext.ts, requestProtection.ts, auth.ts**: the shared `Ctx`, the request protection (security headers, Host and cross-site checks, body limit, JSON only, read-only server) and sign-in, sessions and permissions (`decide()` and `ROUTE_RULES`); `routes/people.ts` holds the people and roles routes.
- **server/readFilters.ts, seenFiles.ts, audience.ts**: how each route leaves out what a role cannot see (`READ_FILTERS`; a route with no entry is refused to such a person), which stored files it may read, and which roles miss an element (for people who see everything).
- **server/agentAuth.ts, core/mcpAccept.ts**: a coding agent as the one who asks: its role or person, the short list of routes that its app answers (`AGENT_ROUTES`), and the OK that a project needs on this computer.
- **mcp/**: `dp mcp` (PRO-12): the MCP server over standard input and output (`serve.ts`, the only file that loads the MCP library), what each tool asks (`tools.ts`), the one way to ask dP (`desk.ts`), its texts (`answers.ts`, `texts.ts`, `operations.ts`), and `dp mcp accept` and `revoke` (`accept.ts`).
- **core/users.ts, roles.ts, shared/permissions.ts**: the users file (who holds which role, hub permissions, the last-manager guard), each project's role definitions (`architecture/roles.json` and the accepted copy `.dp/roles-accepted.json`), and the permission names and presets. `shared/roleWords.ts` holds the plain-word wording and diffs of roles and access that the People and permissions page (`ui/src/pages/PeoplePage.tsx`), History and `dp diff` share.
- **server/routes/**: thin routes, one `register<Area>` each (`readModel`, `drafts`, `edits`, `model`, `sidecar`, `code`, `decisions`, `findings`, `metrics`, `characteristics`, `contracts`, `traces`, `testing`, `comments`, `checklist`, `reviews`, `reference`, `attachments`, `notices`, `commit`, `push`, `people`, `hub`, `hubSettings`, `import`, `digests`, `bmo`, `bmoConversations`, `bmoTalk`, `help`, `ui`).
- **server/interceptProxy.ts, testSession.ts, keptMessage.ts, testingLog.ts**: System Testing; an intercept point is a listener on 127.0.0.1 that forwards HTTP/1.1 calls to a target, with one session per project. A message is kept as its bytes and masked each time it is asked for; the log file is optional.
- **import/**: brings a codebase into the model one C4 level at a time; scan, intake, analysis, the guided import (`interview*.ts`: questions computed from the scan, the model and the stored answers, no LLM; `fromInterview.ts`: answers to an import file; what BMO suggests is added beside dP's questions by `assistant/interviewSuggest.ts` and changes none of them), checks, importer, review; review data stays in `architecture/import/`, never in the model.
- **assistant/**: the optional BMO assistant; the server builds every prompt and chooses every file; backends are handoff (writes a file, calls no model), command (the person's own agent program) and provider (Claude API, OpenAI API, Ollama and OpenAI-compatible servers, with plain `fetch`); each model has one context window that limits a run (COD-16). `talk*.ts` is "Talk it through" (COD-13): the plan of the rounds with no LLM, what a round is told, and the person's own talk, kept outside the model. `agentContext.ts` and `agentText.ts` write what a coding agent reads about a part, with no LLM, and `dataBlocks.ts` puts the texts of a model into blocks that are marked as data.
- **shared/types.ts**: the API contract, re-exported by `ui/src/types.ts`; also `decisionAlerts.ts`, `secretFields.ts`.

## 4. How a change flows

A UI edit, as far as `CLAUDE.md` and the top comments describe it. Names of individual route functions are left out.

```mermaid
sequenceDiagram
  participant UI as UI (useModel.mutate)
  participant R as API route (server/routes)
  participant P as Project.edit (core/project.ts)
  participant M as modelEdits.ts
  participant D as architecture/ files
  UI->>R: HTTP request (JSON, X-DP-Model header)
  R->>R: protection, role check, writable()
  R->>P: edit(fn) via ctx.edit
  P->>M: run change on a copy (model rules)
  M-->>P: changed copy, or ModelError
  P->>P: syncViews, syncFlows, prune, validate
  P->>D: atomic write (workspace.json, sidecar, decisions)
  P-->>R: becomes current
  R-->>UI: JSON response (422 and message on ModelError)
  UI->>R: reload state (mutate reloads after every edit)
```

Points from the sources: an edit is refused if it adds a validation error; errors already in a file opened from elsewhere do not block unrelated edits; one process handles one change at a time, and between processes (`dp serve` and `dp mcp` on one project) a short lock in `.dp/lock/` does that, taken from the first look at the files to the last write of a change (`src/core/modelLock.ts`; reading takes none); each draft is its own `Project` with its own undo history. In `Project.edit` (`src/core/project.ts`) the order is: reload if the files changed on disk, clone the workspace, sidecar and decisions, run the change, then `syncViews`, `syncFlows`, `prune`, sort the decisions, check `addedErrors` against the errors the files already had (a `ModelError` if any are new), push the undo snapshot (when recorded), and write.

A call of a coding agent's tool goes the same way. The agent is one more client of the routes, inside the process of `dp mcp`:

```mermaid
sequenceDiagram
  participant A as AI app (the person's own)
  participant S as mcp/serve.ts, tools.ts
  participant D as mcp/desk.ts
  participant R as dp's app in this process (routes, agentAuth.ts)
  participant F as a draft's files
  A->>S: tools/call over standard input
  S->>D: ask, or write
  D->>D: who and which role, "Use an LLM", the OK (at every call)
  D->>R: request to a route of AGENT_ROUTES
  R->>R: permission check, what the role cannot see
  R->>F: propose_draft only: lock, copy of the draft, one edit
  R-->>D: JSON response
  D-->>S: the answer, or a refusal with its reason
  S-->>A: text: dp's words, and the texts of the model in blocks
```

`dp serve` can have the same project open. It finds the changed files at its next look, as after any change on disk.

## 5. Key rules

- All model edits go through `src/core/modelEdits.ts`; server routes stay thin.
- `src/shared/types.ts` is the API contract and must stay free of Node and DOM imports. `ui/src/types.ts` re-exports it.
- The built UI is committed in `static/` with fixed file names (`index.html`, `assets/app.js`, `app.css`, `diagram-layout.js`, the files of the typeface `inter-*.woff2`, and `licences.txt`). After UI changes, rebuild and commit `static/`; CI fails if the build changes it.
- Data on disk: `architecture/workspace.json` (Structurizr workspace, stable key order, readable slug IDs, unknown fields kept) and `designperspectives.json` (the sidecar). Anything else per object goes in `dp.*` properties inside the workspace. Exceptions: `comments/` and `checklist/` (one file per thread or item), decisions as Markdown files, and `import/` review data.
- Requests choose the model version with the `X-DP-Model` header (`main`, `draft:<id>`, `ref:<git ref>`) and the comparison with `X-DP-Compare`.
- Code import and BMO output end as proposals: a draft, or suggestions beside the questions of the guided import, never a direct change to the main model. What a coding agent proposes ends in a draft too.
- A tool of `dp mcp` only calls routes. It reads no model by itself, and a route that it needs goes into `AGENT_ROUTES`.
- Everything is TypeScript; no other language.
- After changing model, ops or demo code, run `npm run make-demo` and commit `demo/`; after adding tests run `npm run test:list` and commit `tests/TESTS.csv`.
- Branch from `main`; do not commit directly to `main`.

## 6. Not shown and unconfirmed

Not shown:

- The UI's internal structure (`canvas/`, `hooks/`, `panels/`, `pages/`, `drafts/`, `inspect/`, `testing/`, `common/`, `fonts/`, `styles/`), described in `.claude/CLAUDE.md` but not drawn here.
- Other folders: `config/` (tool settings), `docs/`, `demo/` (sample model, hub, traces, `web-app/`), `scripts/` (`make-demo.ts`, `make-demo-hub.ts`, `list-tests.ts`, `ci-local.ts`, `install-hooks.ts`, `write-folder.ts`), `tests/`.
- Per-route paths, the System Testing flow in detail, sign-in internals, `src/core/users.ts` and credentials encryption (`DP_SECRET_KEY`).

Unconfirmed:

- `src/server/routes/hub.ts` is described in CLAUDE.md as serving the hub-level routes; how a single project answers them "as a hub of one" is taken from CLAUDE.md, not read in code.
- Whether the arrows in section 3 match the real import graph (drawn from CLAUDE.md descriptions, not from reading imports).
- `ui/src/diagramCost.ts` and `ui/src/lineColours.ts` are not described in CLAUDE.md. From their header comments: `diagramCost.ts` works out the cost line of a diagram (the scope's own total, plus a second row for costly boxes outside it); `lineColours.ts` works out a diagram's own colours from the kind or the ID, stored nowhere, with hand-set styles and overlays winning. Neither is drawn here.
- Whether the UI folders and files added since 2026-11-20 are all listed (a tree comparison was made only for the two files above).

## 7. Questions for the owner

1. Should this overview become a real dP model of this repository (and then replace this page, or be generated into it)?
2. Where would that model live? `.gitignore` ignores `/architecture/` at the repo root (it is the output of a local `dp serve --demo`) and `/local/`. A committed model would need another folder (for example under `docs/`) or a change to that ignore rule, which also affects what a local `dp serve` in the repo root writes.
3. Should the UI get its own component diagram, or stay out of this overview?
4. Is the "CI" actor in the context diagram worth keeping, or should it be limited to dP's own GitLab pipeline?
5. Mermaid's C4 syntax is experimental. Is a flowchart-only version preferred for stability?
