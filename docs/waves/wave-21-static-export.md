# Wave 21: Static HTML export

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | **21a built** (PR #19; see "Part 21a as built" below); 21b planned. **21a is built early** (folder, snapshot, report, second build target) and later waves add rows to it; 21b (single file, CI examples) is built late. Ready after Wave 26 for 21a                                                                                                                                                                                                                                                                                                                                        |
| **Branch**      | `feat/w21-static-export`, from `main` (one branch for 21a, another for 21b)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Size**        | M–L. **21a** M: the export build, the folder form, the review report and the second build target. **21b** S–M: the single file, the CI examples and `--with attachments` (moved from Wave 16)                                                                                                                                                                                                                                                                                                                                                                               |
| **Release**     | **21a: 0.7.0** (with Waves 26 and 24). **21b: 0.14.0** (with Wave 29). [Wave 28b](wave-28-quality-for-1-0.md) (0.15.0) follows, because its accessibility audit also audits the exported single file                                                                                                                                                                                                                                                                                                                             |
| **Depends on**  | 21a: [Wave 26](wave-26-review.md) (the role definitions that `--as ROLE` names). Nothing else is required: **21a is built before Waves 2 to 20, which add read data later**, so the rule in [README.md](README.md#rules-for-every-wave-agent) applies: a wave that adds read data adds its export row and its test. [Wave 19](wave-19-lenses-for-roles.md) (0.12.0) later puts the hiding filter in front of the read functions this export calls. 21b: 21a, and the second build target proven in three browsers |
| **Owner items** | PRO-18 (export). Not one of the twelve features: it is how a model is shared with people who cannot run Node, and it supports features B and E                                                                                                                                                                                                                                                                                                                                                                                   |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

`dp export html` writes a snapshot of one project that opens in a browser with no server: the same UI, read-only, showing every diagram, element, note, decision, comment and the other data the waves add. A person can attach it to an email, host it on any static web host, or publish it from CI next to `dp check` and `dp diff`. Before anything is written, dp shows the person exactly what will be in it, because an export contains everything the model contains. When the project hides data from some roles, the export is made **as one of those roles** and shows only what that role sees.

## What exists today [Fact]

- **Sharing today is `dp serve --read-only`.** It needs Node and a running server; there is no export command (`src/cli.ts` has no `export`).
- **The UI reaches the server in one place.** `ui/src/api.ts:129-136`, the `request` function, is the only call to `fetch` in `ui/src`, and it sends the model version in the headers `X-DP-Model`, `X-DP-Compare` and `X-DP-Project`. No `EventSource` is used.
- **The server already answers every read with one function per route.** About 37 `app.get` routes across `src/server/routes/`; the ones a viewer of a model needs are `/api/state`, `/api/diagrams/:key`, `/api/decisions`, `/api/decisions/:id`, `/api/comments`, `/api/checklist`, `/api/code/*`, `/api/history`, `/api/hub`, `/api/home`, `/api/catalog`. Diagram keys are computed from the model (`src/core/diagrams.ts`, documented at its top).
- **The UI already has a read-only mode.** `/api/state` carries `readOnly` and an `access` map of what the viewer may do (`src/server/routes/readModel.ts:16`, `src/server/routeContext.ts:76-93`); buttons that write are hidden when it says no.
- **The UI uses hash routes** (`ui/src/Router.tsx`, `useNavigation.ts`), so it needs no server-side routing.
- **The built UI is three files:** `static/assets/app.js` (about 1.0 MB), `app.css` (about 0.1 MB) and `diagram-layout.js` (about 1.5 MB, the lazily loaded elkjs: `ui/src/canvas/layout.ts:19`).
- **The built page cannot open from a disk folder as it is.** `static/index.html` loads `<script type="module" crossorigin src="/assets/app.js">`: an absolute path, as a module script. The consequence for a page opened as a `file:` address (browsers refuse module scripts and `fetch` there, and an absolute path points at the disk root) is [Training, not verified here; step 1 checks it in Chrome, Firefox and Safari].
- **Redaction exists** for text that goes to BMO (`src/assistant/redact.ts`, COD-03): it masks values that look like secrets.
- **Precedent for a report before an outward step:** the BMO preview shows the exact prompt and its hash before anything is sent (COD-08).
- **Local-file references** (`local:` paths, SEC-03, Wave 3 and Wave 16) store a path that can show a user name. The export shows the path text the person stored, never the file.
- **Roles** (Wave 26): each project defines its roles; a role can name tags it cannot see (enforced by the filter of Wave 19).

## Design

1. **Command.** `dp export html [PATH] --out DIR [--version main|ref:<git ref>] [--as ROLE] [--with LIST] [--without LIST] [--single-file] [--yes]`.
   - **Default is a report, not a write.** Without `--yes` dp prints the review report (item 4) and exits with code 0 and writes nothing. With `--yes` it writes `DIR`. A CI job uses `--yes` and `--without` to make its choice explicit and stable.
   - `--version main` (the default) is the model on disk; `ref:<git ref>` reads the committed model through `src/core/git.ts`, so a pipeline exports exactly the commit it runs on. A draft is never exported (a draft is a proposal, not a published state).
   - **`--as ROLE`** runs the same filter as a person who holds that role, so the export holds only what the role can see. It is **required when the project has any hiding rule**. The report says "Exported as <role>" and lists what the role cannot see; a project with no hiding rule needs no flag. An unknown role is an error. Until Wave 19 builds the filter, an export of a project that has a hiding rule is refused with "hiding rules are stored but not enforced yet", so nothing leaks in the meantime.
2. **Data path: a snapshot of the answers.** The export builder calls the same read functions the routes call (so the permission and hiding rules apply to it with no second code path), once per diagram key and once per list, and writes the results as JSON keyed by the route and the model version. In the exported page `ui/src/api.ts` answers a GET from that snapshot and refuses any other method. The UI is otherwise the same code. [Trade-off, below.]
   - The page knows it is an export from a global the export writes (`window.__DP_EXPORT__`), which also carries what is shown in the banner: the project name, the commit (when `ref:` was used), the role (when `--as` was used) and the date given by the person or by `--date` (never the clock, so the same input gives the same bytes).
   - `/api/state` in the snapshot has `readOnly: true` and an `access` map with every write off, so the UI hides Add, Edit, Undo, Draft, Test, Import, Ask BMO and Credentials with the code it already has. System Testing is never part of an export (a live session needs a server); the samples (`dp.example`) and run addresses (`dp.run.url`) stay in the model and in the report. Step 3 lists any control that is still shown.
3. **Two shapes, both built** (PRO-18). Both come from one **second UI build target**, `ui/vite.export.config.ts`, next to the one that makes `static/`: a classic (non-module) script with relative paths, the model data as `.js` files that set a global instead of being fetched, and elkjs as a separate classic script added with a script tag. [Proposal; the claim that classic scripts and script tags load from a `file:` address where module scripts and `fetch` do not is Training, not verified here. Step 1 checks it in three browsers.] The target's output is committed and shipped like `static/` (in `static-export/`, added to `package.json` `files` and to the CI check that a build leaves the committed files unchanged), and `dp serve` keeps using `static/` unchanged.
   - **A folder** (21a, early), for a web host (GitHub Pages, GitLab Pages, an intranet server) **and** for opening `index.html` from disk. This is the point of the second build target: the folder is not limited to people who have a web server.
   - **A single file** (21b, late, `--single-file`), for an email attachment or a chat message: the same page with the script, style, data and elkjs inline in one `.html`. About 2.6 MB plus data.
4. **The review step.** The report is the guard against publishing something by accident. It lists, from the model as it will be exported:
   - **Counts** by kind: elements, relationships, diagrams, flows, decisions (by status), notes and stickies, comment threads, library entries, attachments (names and sizes).
   - **What commonly should not leave the team**, each with a count and the first five examples: **comments with their author names** (so a person can remove them with `--without comments`), **cost lines** (`dp.cost`), sensitive-data markers (`dp.sensitive`, `dp.data`), run addresses (`dp.run.url`), links (`dp.links`), **local paths and the user names in them**, owner names and e-mail addresses in `dp.owner`.
   - **Secret-looking values** found by the redaction rules of COD-03 in any text field. These **refuse the export** (exit code 1) until the field is changed or the person adds `--allow-secret-looking` and names the field.
   - **Who it is for:** "Exported as <role>" and what that role cannot see, or "no hiding rules".
   - **What was left out** by `--without` and by the defaults below.
   - A hash of the exported content, so the report a person approved and the files a pipeline wrote can be compared.
5. **Defaults and options.** The rule: everything about the architecture, its discussion, its costs and where its files live is in; the files themselves, server-side data and anything from tools are out. Two lists, with no overlap:
   - **Included by default, removable with `--without`:** the model (elements, relationships, diagrams, flows, tags, technology, characteristics ratings, the C4 information), and, each with its switch, `notes` (notes and stickies), `decisions`, `comments`, `costs` (cost lines and the cost overlay's figures), `links` (`dp.links`), `owners` (`dp.owner`), `addresses` (`dp.run.url`), `local-paths` (the path text of a `local:` reference; without it only the file name shows), `library`, `keycode`, `findings` (findings and acknowledgements), `contracts` (references). The characteristics table has no switch: it is computed from the model.
   - **Left out by default, added with `--with`:** `attachments` (the files themselves; by default an attachment shows as its name and path), `code` (files from the code root), `checklist`, `metrics` (the Metrics page with its "how it is calculated" text, the overlays and the Coupling section; built in Wave 7, the owner's choice; never the tab "From the code scan", which names folders of the code), `import-review` (the import review data and the digests of Wave 22), `bmo-runs` (BMO runs, including design-review results).
   - **There is no `work` option:** linked work is not part of 1.0.0.
   - **Always refused:** a secret-looking value (item 4). **Never exported:** `.dp/` contents, credentials, users and role assignments, drafts, comment authors' sign-in data.
6. **What each wave contributes.** Taken from the line "Static export" in each wave file, as the rule in [README.md](README.md#rules-for-every-wave-agent) asks:

   | Wave                      | In the export                                                                             |
   | ------------------------- | ----------------------------------------------------------------------------------------- |
   | 2 Notes and comments      | Stickies, object notes and comments (comments are in by default)                          |
   | 3 Library                 | The library, read-only. The reference records                                             |
   | 4 Variants                | Conditions, variants, CRUD letters and the matrix                                         |
   | 5 Key code                | Key code, not search                                                                      |
   | 6 Findings                | Findings and acknowledgements                                                             |
   | 7 Metrics                 | Out by default. `--with metrics` adds the Metrics page and its "how it is calculated" text (built) |
   | 8 Rules                   | The findings list, read-only                                                              |
   | 9 Characteristics         | The table (quarter-step ratings, qualities rows)                                          |
   | 13 Contracts              | Contract references, not fingerprints                                                     |
   | 16 Attachments            | Names and paths by default; the files only with `--with attachments`                      |
   | 19 Lenses and hiding      | `--as ROLE` runs the filter; the report names the role                                    |
   | 22 Digests                | Part of `import-review`                                                                   |
   | 34 Notifications          | Not in the export (per person and per browser): the export's bell has no "Since you looked" section and makes no request |
   | 11, 27                    | What BMO proposes in a design review is a BMO run and stays out (`bmo-runs`); the rows people answer are checklist items and follow `--with checklist` (Wave 31). The export's page offers "Elements as CSV" from its snapshot (Wave 27), so no export option is needed |
   | 1, 14, 15, 17, 18, 20, 29 | Not affected or not included                                                              |

7. **No request leaves the page.** The export loads no font, script or image from another site. A `<meta http-equiv="Content-Security-Policy">` with `default-src 'none'` and `script-src` set to the hash of the inline script (single file) or `'self'` (folder) is written into the page. Attachments that are included are served from the export's own files; a PDF is a download, an image is shown through `<img>` (Wave 16's rules).
8. **A hub** is exported one project at a time: `dp export html PATH` where PATH is the project folder. The home page and the catalog are not part of an export. Exporting a whole hub is a planned feature ([../planned_features.md](../planned_features.md) A9). A project that links to catalog entries shows its linked copies, which are in its own model. One export never mixes projects, so it cannot carry a project the person was not meant to publish (each project has its own roles).
9. **CI examples** (21b). `demo/ci-examples/` gets a GitLab Pages job and a GitHub Pages workflow that run `dp export html --version ref:HEAD --out public --yes` (with `--as ROLE` when the project hides data). They are examples for people's pipelines, not this repository's CI and not a connected service.
10. **Banner.** A thin bar at the top of every page says "Read-only snapshot of <project>", the commit when there is one, and the date. It cannot be dismissed, so a copy of a page cannot pass as a live model.
11. **Demo.** The demo tour exports the demo and opens the result from disk.

## Determinism

| Output                                                    | Class                                                    |
| --------------------------------------------------------- | -------------------------------------------------------- |
| The files of an export (same input, same bytes, no clock) | computed                                                 |
| The report's counts and its hash                          | computed                                                 |
| Secret-looking values found                               | approximate (a rule known to miss cases: COD-03's rules) |
| "Commonly should not leave" lists                         | heuristic (a hint by field name, not a judgement)        |

## Stop and ask if

- The check in step 1 shows that a classic script, or a script added with a script tag, does not load from a `file:` address in one of the three browsers. Then the folder needs a web host and the single file is dropped, or it ships without automatic layout (positions are stored in the model, so a diagram still draws). Tell the owner which. This is why 21a runs first.
- A write route or a control that needs the server is still reachable in an exported page.
- The secret check finds a value in the demo model. That would be a bug in the check or in the demo.
- Someone asks to include System Testing, BMO or drafts in an export. They need a server by nature.
- A read function the export needs cannot be called without a request (it reaches into a route's state). Move the read into `src/core/` first; do not copy it.

## Steps and agents

| #   | Step                                                                              | Agent · model                          | Files                                                                                                                  | Done when                                                                                                                                    |
| --- | --------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor, and check the `file:` behaviour of the current build in three browsers | Explore · Haiku, then the main session | The files above, `static/index.html`                                                                                   | Anchors confirmed; the check is written in the review file                                                                                   |
| 2   | Snapshot builder: which routes, keyed by version; byte-stable output              | general-purpose · Opus                 | `src/core/exportHtml.ts` (new), `src/server/routes/*` (read)                                                           | Every route the UI calls in read-only mode has an entry; two runs give identical bytes                                                       |
| 3   | UI export mode: the `api.ts` switch, the banner, hidden controls                  | general-purpose · Sonnet               | `ui/src/api.ts`, `ui/src/App.tsx`, `ui/src/exportMode.ts` (new)                                                        | An exported demo opens, every diagram and page reads, no control writes                                                                      |
| 4   | Review report, `--without`, `--with`, the secret refusal, the CLI                 | general-purpose · Opus                 | `src/core/exportReport.ts` (new), `src/cli.ts`                                                                         | The report matches the content; the refusal works on a planted secret                                                                        |
| 5   | The export build target (21a: step 3 needs it); the single-file inlining is 21b   | general-purpose · Sonnet               | `ui/vite.export.config.ts` (new), `ui/package.json`, `package.json` (`files`), `scripts/ci-local.ts`, `.gitlab-ci.yml` | The folder and the single file open from disk in three browsers; the CI check that committed build output is current covers `static-export/` |
| 6   | CI examples (21b), docs                                                           | general-purpose · Haiku                | `demo/ci-examples/`, README, CLAUDE.md, decisions.md, the review file (notes for the release entry, not the CHANGELOG) | Docs updated                                                                                                                                 |
| 7   | Tests, by a different subagent from steps 2 to 4                                  | general-purpose · Sonnet               | `tests/unit/export-*.test.ts`, `tests/browser/export.spec.ts`                                                          | As listed below                                                                                                                              |
| 8   | Review                                                                            | main session                           | —                                                                                                                      | `/code-review` (high) and `/security-review` findings fixed                                                                                  |

## Required in this wave

- **Routes.** None: the export is a CLI command and reads the project from disk. (A UI "Export…" dialog would need a route and a `ROUTE_RULES` entry with its own permission; it is out of scope.)
- **Hub** and **read-only mode:** `dp export html` works on a project folder of a hub and on a read-only project; it writes only to `--out`, which must not be inside `architecture/`, `.dp/` or the code root.
- **Model data.** None added.
- **Later waves.** Each wave that adds read data adds its export row and test (the README rule); a forgotten line would leak or drop data.
- **Security model** in `docs/CONTRIBUTING.md`: the export as a path by which the model leaves the machine, the review, the refusal and the options.
- **Performance.** A test on a generated project of 2,000 elements with 200 diagrams: the time and the output size, written down in the review file.

## Tests

- **Bytes.** Two exports of the demo are identical. A one-word change in a note changes only the files that carry it.
- **Reads.** Every diagram of the demo opens in the exported page; every page the read-only UI offers opens.
- **No writes.** In the exported page no `POST`, `PUT`, `PATCH` or `DELETE` is sent (the test fails on any); the controls for writing are not shown.
- **Defaults.** With no options, comments (with the author field named in the report), cost lines and the path text of a `local:` reference are in the files; attachments appear as name and path, never the file; code files, the checklist, import review and BMO runs are absent. `--without comments`, `--without costs` and `--without local-paths` each remove them and the report says so; `--with attachments` adds the files.
- **Report.** Counts match a hand-counted small model; a `local:` path, a cost line, a comment author and a `dp.run.url` each appear under their heading; `--without links` removes `dp.links` from the files.
- **`--as ROLE`.** With a hiding rule in the project the command refuses without `--as`; with it the files hold nothing the role cannot see (once Wave 19's filter exists, the test is extended to every file) and the report names the role; an unknown role is an error. Before Wave 19, a project with a hiding rule is refused.
- **Secret refusal.** A planted token-shaped value in a note refuses the export with the field named; `--allow-secret-looking` names it and goes ahead.
- **Versions.** `ref:<git ref>` exports the committed model, not the working tree.
- **No outward request.** The page loads nothing from another origin (browser test with requests recorded).
- **Single file** (if built). The file opens from a `file:` address in Chromium and shows a diagram.

## Docs

- **Decision entry:** edit the export entry (PRO-18) to state the snapshot design, the report as the guard, the defaults, `--as ROLE` and the single file. State the current rule only.
- **README:** `dp export html`. **CLAUDE.md:** `exportHtml.ts`, `exportReport.ts`, `exportMode.ts`. **CONTRIBUTING.md:** the security model paragraph.
- **planned_features.md:** whole-hub export stays planned (A9). **demo/README.md:** one paragraph.
- **`docs/determinism.md`:** rows for this wave.

## Out of scope

- A UI button or route that writes an export.
- Hosting: dp does not publish anywhere; the person or the pipeline does.
- A live, auto-updating site (that is `dp serve --read-only`).
- Exporting a hub as one site, or a folder per project with an index page (planned feature A9).
- Search over the code, System Testing, BMO, drafts, the History page and anything else that needs a server or git.

## Part 21a as built

Built on `feat/w21a-static-export` and merged into `main` through GitHub PR #19 (merge commit 126fd61) on 2026-12-18. The plan above stays as the plan for 21b; this part says what exists and where it differs. 21b (the single file, the CI examples, and `--with attachments`: the attached files themselves, which Wave 16 leaves out and lists by name and path, owner 2026-12-19) is not built, so this file stays.

### What was built

1. **`dp export html`** (`src/cli.ts`, `src/export/exportHtml.ts`): `dp export html [PATH] --out DIR [--model main|ref:<git ref>] [--as ROLE] [--with LIST] [--without LIST] [--date YYYY-MM-DD] [--allow-secret-looking FIELD] [--code-root DIR] [--yes]`. Exit codes 0 (written, or the report of an export that would be written), 1 (refused), 2 (no model, or the git ref cannot be read). Without `--yes` it prints the report and writes nothing. The folder is written whole into a sibling temporary folder and then swapped in; an earlier export is replaced only when its folder holds nothing but an export.
2. **The snapshot** (`src/export/materialise.ts`, `src/export/snapshot.ts`): the chosen version is copied into a temporary project (the workspace, the sidecar, decisions, comments, and the checklist with `--with checklist`; never drafts, the import folder, roles or `.dp/`), the `--without` choices are applied to that copy as model edits (`withoutProperties` in `src/core/modelEdits.ts`), and the real app answers every read in process (`buildApp(…, {readOnly: true, noCode: true})`; `noCode` is an internal option: no code folder is read). The keys are `/me`, `/hub`, `/catalog`, `/state`, `/comments`, `/checklist`, `/decisions`, every diagram and flow, and the diagrams those link to (drill-downs and line details). A typed cleaning table blanks folder paths, the clock, git, drafts and permissions in `/state` and `/hub`; a field a later wave adds fails `tsc` until it is classified. The build refuses if any file holds the project, code, temporary or home folder path. Files: `index.html` (a fixed page with a Content-Security-Policy), `assets/` (copied from `static-export/assets`), `data/index.js` and one `data/d-<hash>.js` per diagram, loaded by a script tag when it is first opened. `ref:` reads the model, the decision files and the comment and checklist files at that commit (`recordFilesAt`, `commitDay` in `src/core/git.ts`).
3. **The report and the refusals** (`src/export/exportReport.ts`): counts; what commonly should not leave the team (comment authors, cost lines, sensitive-data markers and data owners, run addresses, links, owners with an e-mail-like value flagged); who it is for; what was left out; secret-looking values; files, size and a content hash (sha256 over the sorted `path\0sha256` lines). A secret-looking value (COD-03's rules) refuses the export unless each field is named with `--allow-secret-looking`; the report names the field, never the value. Any hiding rule (a role with `cannotSee` in `roles.json`, the accepted copy, or the exported commit) refuses the export until Wave 19.
4. **The second build target** (`ui/vite.export.config.ts`, `ui/src/buildFlags.d.ts`): one classic script (`static-export/assets/app.js`), `app.css`, and elkjs as a classic script (`diagram-layout.js`) that `ui/src/canvas/layout.ts` loads with a script tag in that build. Committed and shipped like `static/` (`package.json` `files`, `scripts/check-package.ts`), and checked to be current by `npm run ci` and `.gitlab-ci.yml`. `static/` is byte-identical to before.
5. **The UI's export mode** (`ui/src/exportMode.ts`, `ui/src/api.ts`, `ui/src/common/SnapshotBanner.tsx`, `ui/src/App.tsx`, `ui/src/Router.tsx`): reads are answered from the snapshot and any change is refused with no request; the banner ("Read-only snapshot of <project> · commit · date · as role") cannot be dismissed; BMO, System Testing, Import, drafts and versions, backtracking and the hub pages are left out.
6. **The demo**: its sample values use placeholders (no token, password hash or IBAN), so it exports with no secret-looking value; the redaction rules treat a database column type (`VARCHAR2(128)`, `NUMBER(10, 2)`) as a type name (`isColumnType` in `src/shared/secretFields.ts`).
7. **Docs**: PRO-18 states the export as built; the security model in `docs/CONTRIBUTING.md`; README; the CLAUDE.md map; manual test rows MT-DRAFT-287 to 298; demo tour stop 19.

### Differences from the plan

- **`--model`, not `--version`.** `--version` is dp's own flag (it prints the version), and taking it for the export would have changed how every command reads its options. `--model` takes the values of the `X-DP-Model` header (`main`, `ref:<git ref>`).
- **`src/export/`, not `src/core/`.** The snapshot builds the server app, and `src/core` never imports `src/server`; the folder sits beside `src/import/` and `src/assistant/`.
- **`--code-root`** was added: the `--out` rules need to know the code folder (default: the project folder). The export never reads it.
- **Owner answers (2026-12-17):** `--out` may be a subfolder of the project (such as `./public`), not `architecture/`, `.dp/`, the project or code folder, or a parent of either. `--with attachments|code|import-review|bmo-runs` are accepted names and refused with "not available yet". The date is `--date`, else the commit date for `ref:`, else none (the page's today is `0000-01-01`, so no decision shows overdue). Playwright's Firefox does not start on the owner's macOS ("Could not find profile folder", also when started by hand), so the Firefox run of the export test is left to CI on Linux.
- **Stop and ask that fired:** the secret check found six secret-looking values in the demo. Answer: fix the demo (placeholders), and, for the one hit that was the rule over-reaching (a `VARCHAR2(128)` column type), treat database column types as type names.
- **`--without costs`** removes the cost lines (`dp.cost`) and keeps the sidecar's cost bands and currency (settings, not costs). **`--without links`** removes `dp.links` and the main link (`url`) of elements and relationships.
- **Code diagrams** draw no boxes in an export (they are computed from the code, which is not exported); the panel lists the mapped file names and says "Code files are not part of this snapshot."
- **No determinism file yet** (`docs/determinism.md` is written by Wave 1), so the rows are here:

| Output | Class |
| --- | --- |
| The files of an export (same input, same bytes, no clock) | computed |
| The report's counts and its hash | computed |
| Secret-looking values found | approximate (COD-03's rules, known to miss cases) |
| "Commonly should not leave" lists | heuristic (by field name) |

### How it was checked

- **The `file:` check (step 1)**, in a throwaway page with the export's Content-Security-Policy: a classic script, a script added at run time, elkjs as a classic script, `localStorage` and the address hash all work from `file:` in Chromium and WebKit. A `style` attribute set by `setAttribute` is blocked by `style-src 'self'`; React sets styles through the DOM, which is allowed.
- **Tests** (by agents that did not write the code): `tests/unit/export-snapshot.test.ts`, `export-report.test.ts`, `export-cli.test.ts`, `export-scale.test.ts` (shared fixture `tests/unit/exportFixture.ts`), and `tests/browser/export.spec.ts` (Chromium and WebKit; Firefox on CI): every one of the demo's 125 diagram and flow keys opens from disk and draws, the page asks for nothing the snapshot lacks, every request is a `file:` GET, no write control is shown, Delete and Ctrl+Z send nothing.
- `CI=1 npm run ci` passed (1,645 unit and API tests, 333 browser tests), and again after the review fixes (1,649 and 335).
- `/code-review` (high) found 5 important points and 3 small ones, all fixed: `--without links` kept the main link; the path guard matched a path prefix without a boundary (a project at `/app` refused `/apps/1`); backtracking was offered in an export and always failed; an unquoted `VARCHAR2(128)` was still masked; the new WebKit and Firefox test projects broke a Chromium-only setup (they now run when installed, and CI sets `DP_E2E_ALL_BROWSERS=1`); a `.DS_Store` made an empty `--out` "not empty"; the package list in the security model lacked `static-export/`; this section records why the public surface changed.
- `/security-review`: no finding at confidence 8 or more. One below that bar (6 to 7 of 10) was fixed in 319c6bb: a committed file name with a line break in `decisions/`, `comments/`, `checklist/` or the model folder could ask `git cat-file` for a second object (the index, a stash, another branch), so a `ref:` export could carry content that was never in the commit. `blobsAt` in `src/core/git.ts` now skips names with control characters; `tests/unit/git-record-files.test.ts` plants such a name. Also checked and sound: git calls (checked refs, no shell), the `--out` rules and the folder swap (no link followed), the hiding-rule refusal (fails closed), the cleaning tables and the path guard, the escaping of the page title and the data files, the Content-Security-Policy, and the column-type exception in the redaction rules.
- **The public surface** (`tests/fixtures/surface.json`) adds the `dp export` group, `dp export html` with its flags, and its exit codes, because the wave adds that command.

### Performance

Measured on 2026-12-17 on an Apple M6 (arm64), `tests/unit/export-scale.test.ts`: a generated project of 2,010 elements, 4,005 lines and 211 diagrams exports in about 27 s (writing the folder: 14 ms), 221 files, 15.6 MB. The budget is 3× that (81 s) × `DP_SCALE_FACTOR`; `DP_SCALE_EXPORT=0` skips the test. Almost all the time is the app computing each diagram, the same cost as opening them one by one in `dp serve`. The demo exports in about 0.1 s (130 files, 3.3 MB).

### Limits and not verified

- Firefox was not run on this machine (see above); the `.gitlab-ci.yml` steps (the `static-export/` check, three browsers) were never run on GitLab.
- Safari itself was not driven; WebKit (its engine) was.
- WebKit refuses more than 100 address changes in 10 seconds; the browser test paces itself there. A person clicking through diagrams very fast in Safari could meet that limit.
- An exported page has no search over code, no History, no backtracking and no System Testing (they need a server or git).
- A hub is exported one project at a time; a whole-hub export is planned feature A9.
- `--as ROLE` names the role in the page and the report; the filter that keeps a role's hidden data out is Wave 19, and until then a project with a hiding rule is refused.

### Notes for the release entry

- Added: `dp export html` writes a read-only snapshot of one project (the model on disk, or a git commit) as a folder that opens in a browser with no server, from a web host or from disk. Without `--yes` it prints a report of what the export holds and writes nothing; `--without` and `--with` choose what goes in; a secret-looking value or a hiding rule refuses the export.
- Changed: the demo's sample values use placeholders instead of token-shaped values.
- Fixed: BMO's masking no longer hides a database column type (such as `VARCHAR2(128)`) next to a column named like a secret.
- Fixed: a committed file name with a line break can no longer make dp read content from outside that commit when it shows or exports an older version.

### Questions

None open.

### Feedback

## Start prompt

```
Run Wave 21 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-21-static-export.md, and follow them: branch from main as the header says,
run the steps with the agents and models in the table, brief each subagent with files and
line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
