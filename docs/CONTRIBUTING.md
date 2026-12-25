# Contributing, conduct and security

This one file covers how to work on designPerspectives, how we treat each other, and how to report a security problem.

- [Contributing](#contributing)
- [Code of conduct](#code-of-conduct)
- [Reporting a security problem](#reporting-a-security-problem)
- [Security model](#security-model)

# Contributing

Thanks for looking at the project. This part explains how to set up, check and send a change.

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Read `docs/decisions.md` before you change a design choice. It records each settled decision and its cost. If your change makes or changes a decision, add or edit its entry so it states the current decision, and say so in the pull request; a maintainer confirms every decision before it is merged. Every open question is in one list, `docs/open_questions.md`; a plan, wave file or planned feature that depends on one cites its id there and does not keep its own copy.

## Setup

You need Node.js 20.11 or later.

```bash
npm ci
cd ui && npm ci
```

`npm ci` also builds `dist/` (the `prepare` script).

## Run it

Start the server on a sample model:

```bash
npm run dp -- serve --demo my-demo
```

To work on the browser UI, run the server and the UI dev server in two terminals:

```bash
npm run dp -- serve --demo my-demo   # terminal 1: API on 127.0.0.1:8765
cd ui && npm run dev                 # terminal 2: UI on :5173, proxies /api to the server
```

Under `npm run dev` only, a "Layout limits" button at the bottom-left opens a tuning panel for the screen-size limits (window widths, panel widths, canvas classes). Open it, try values by eye with the sliders and number fields (they apply at once and are remembered in this browser), then press Copy values and paste the result into `ui/src/layoutLimits.ts` and `ui/src/styles/tokens.css`. A value chosen this way lands as a small change to those two files. Production builds do not contain the panel.

## Where the tool settings are

The root holds only what tools require there (`package.json`, `package-lock.json`, `.gitignore`, `.gitattributes`, `LICENSE`).
The other settings are in `config/`: TypeScript (`tsconfig.base.json`, plus a small `tsconfig.json` in `src/`,
`tests/` and `scripts/` so editors find the right settings), ESLint, Prettier, Vitest and Playwright. The npm
scripts pass these paths, and `.vscode/settings.json` points the ESLint and Prettier editor extensions at them.

## Tests

`tests/unit/` runs in Node with no browser (core logic, the API, the CLI); `tests/browser/` drives the real UI in
Chromium. `tests/TESTS.csv` lists every test and what it checks. See [tests/README.md](../tests/README.md).

## Checks to run before a pull request

Run these from the repository root unless a line says otherwise.

- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm run format:check` (Prettier; `npm run format` writes the fixes)
- [ ] `npm test`
- [ ] `npm run test:list` if you added, renamed or removed a test (then commit `tests/TESTS.csv`)
- [ ] `cd ui && npm run build`
- [ ] `npx playwright install chromium` (once per machine)
- [ ] `npm run test:browser`
- [ ] `npm run make-demo` (then commit any change in `demo/`)
- [ ] `npm run dp -- check --strict` on the demo (`npm run dp -- init --demo my-check`, then `npm run dp -- check --strict my-check`)

`npm run ci` runs all of the above, plus the package install test, in one go on this machine (about two minutes);
`npm run ci -- --quick` skips the browser tests and the package test. `npm run hooks:install` makes `git push`
run it first (skip once with `git push --no-verify`). It uses this machine's Node only, so it does not replace CI
on other Node versions or systems.

dp supports macOS and Linux only. CI is `.gitlab-ci.yml`: the same checks on Linux with Node 20 and 22 (there is no macOS job). The format,
built-UI, test list, demo and package checks run with Node 22 only. To run it, add the GitLab project as a second
remote and push to it (`git remote add gitlab <url>`, then `git push gitlab <branch>`); GitHub stays the main
remote and runs no checks.

## Compatibility and the public surface

Three checks keep later changes from breaking people without anyone noticing. They run in `npm test` and in `npm run ci`; the reasons and the update steps are in [tests/README.md](../tests/README.md#guard-rails).

- **Files promised from 0.6.0.** `architecture/workspace.json` (the Structurizr workspace) and `architecture/designperspectives.json` (the sidecar) open and save again with the same bytes, and unknown fields survive an edit. Each released version has a folder of project files under `tests/fixtures/compat/<version>/`, which the compatibility test reads and never writes. A change to either file must be additive (unknown fields are kept) or come with a tested migration. Never edit a fixture to make a test pass.
- **Files promised from the release candidate.** dp's own files (comment files, checklist files, decision files, role definition files) are not promised yet. They change before 1.0.0, so the test only checks that today's demo round-trips. Their fixtures are added once their format has settled, and from then on they are promised the same way.
- **The public surface snapshot.** `tests/fixtures/surface.json` lists the `dp` commands and flags, the `/api` routes with the permission each one needs, the permission names and the starter roles, the `dp check` exit codes, the import schema version and the `dp.*` property keys. A change to any of them fails the test with "The public surface changed". Run `npm run surface:update` (or `npm run surface:check` to compare only) and say in the wave's review file why the change was made. The snapshot does not record descriptions.
- **The package check.** `scripts/check-package.ts` runs `npm pack --dry-run` and fails if the npm package holds a path outside its allowlist, or lacks the files a working install needs. See the security model below.

## Git process

- Branch from `main` for each change. Do not commit to `main`.
- One pull request per change. No stacked branches.
- A change to the UI rebuilds `static/` (`cd ui && npm run build`) in the same commit. CI fails if `static/` is out of date.
- A change to model or demo code regenerates `demo/` (`npm run make-demo`) in the same commit. CI fails if `demo/` is out of date.
- CI runs the checks above, including `dp check --strict` on the demo.
- A maintainer merges.
- A release is a `vX.Y.Z` tag on `main`, with a GitHub release that names the changes from `docs/CHANGELOG.md`. The steps are in [Making a release](#making-a-release).

## More than one session in one checkout

It applies to people and to coding-agent sessions that share one working tree; breaking it has meant repairing lost or mixed work each time.

- **One branch per session.** Start on a branch of your own from `main`, or in your own worktree (`git worktree add ../dp-<topic> -b <branch> main`, then `npm ci` there). Never work on `main`.
- **Never edit a file that another session has modified and not committed.** Run `git status --short` before you start and note what is already modified. A modified file you did not change is off limits: leave it, say so, and wait or work in a worktree. A shared file you must change anyway (`docs/decisions.md`, `docs/planned_features.md`) is edited in a worktree and merged by a maintainer.
- **Commit by path.** `git add <path>…` and `git commit <path>…`, never `git add -A` or `git add .`. Before committing, `git diff --cached --stat` must list only your files.
- **Never run `git stash`, `git reset --hard`, `git checkout -- <path>` or a force push.** Each destroys or hides another session's uncommitted work.
- **Counters and generated files.** Check the next free number of the topic in `docs/decisions.md` when you write an entry, not when you start. Regenerate `tests/TESTS.csv`, `demo/` and `static/` instead of merging them by hand, and build the UI and run browser tests one session at a time, because both write `static/`.

## Making a release

The tag and the release are on GitHub, which holds the repository; the GitLab remote only runs CI. dp is installed from GitHub, not from npm, so the tag is the release. **Nothing below is pushed, merged or tagged until a maintainer says go.** The version is `0.X.Y` before 1.0.0 (PRO-11): a group of features raises X, a fix-only release raises Y. The first release made this way was 0.6.0.

**Before you start**

- Every wave of the group is merged to `main`, and its notes are in its review file (`docs/waves/wave-NN-review.md`; the older stages' limits are in section 31 of the manual test plan).
- `git fetch`; local `main` equals `origin/main`; `git status` is clean.
- `gh auth status` shows the account that owns the repository.

**Steps**

1. **Branch.** `git switch -c release/x.y.z main`.
2. **One small commit: the release change.** Nothing else goes in it.
   - `npm version x.y.z --no-git-tag-version` (changes `package.json` and `package-lock.json`, makes no tag).
   - The line `Version **x.y.z**` in `README.md`, and the install link in `README.md`, `docs/user-guide.md`, `demo/README.md` and the two files of `demo/ci-examples/` (`tests/unit/readme.test.ts` checks them: `.../releases/download/vx.y.z/designperspectives-x.y.z.tgz`).
   - Once Wave 28a is merged ([wave plan](waves/wave-28-quality-for-1-0.md)): add `tests/fixtures/compat/x.y.z/` written by the version being released: its `demo/` as `git show` of the release commit's demo folder, plus a small model written by that version (the compatibility test then keeps every released version opening byte for byte). Then run `npm run surface:check`; if it fails because the release changed the surface on purpose, run `npm run surface:update` and say why in the release's review file.
   - The section `## [x.y.z] - Month - DD - YYYY` at the top of `docs/CHANGELOG.md`, in the format of [PRO-11](decisions.md) and written from what shipped, using the "Notes for the release entry" in the review files of the group (and section 31 of the manual test plan for the older stages). The date is the day the tag is made (0.6.0 keeps the date PRO-11 gave it). Only built, tested, working things are listed.
3. **Check.** `npm run ci` (the full run: typecheck, lint, format, tests, test list, UI build, browser tests, demo, package install). It must end with "All CI checks passed", and `static/`, `static-export/`, `demo/` and `tests/TESTS.csv` must be unchanged from what is committed. Optional but recommended until the first GitLab pipeline has passed: push the branch to the GitLab remote (`git push gitlab release/x.y.z`) for the run on Linux with Node 20 and 22. A failure there blocks the release.
4. **Walk the manual test plan** for what changed in this group ([manual-test-plan.md](manual-test-plan.md)), and at least the demo tour (`npm run dp -- serve --demo`). Write the result in the plan's Result column. A row that fails is fixed before the tag, or the release notes name it.
5. **Pull request.** `git push origin release/x.y.z`, then `gh pr create --base main --title "Release x.y.z" --body-file <the changelog section>`. A maintainer reviews and merges (a merge commit, so the tagged commit is on `main`).
6. **Tag.** `git switch main && git pull --ff-only`. Check that `package.json` says x.y.z and the top changelog heading says x.y.z. Then `git tag -a vx.y.z -m "designPerspectives x.y.z"` and `git push origin vx.y.z`.
7. **GitHub release.** Extract the section as the notes and publish it:
   ```
   awk -v h="## [x.y.z]" 'index($0,h)==1{f=1;next} /^## \[/{f=0} f' docs/CHANGELOG.md | sed '/./,$!d' > "${TMPDIR:-/tmp}/dp-notes.md"
   gh release create vx.y.z --title "x.y.z" --notes-file "${TMPDIR:-/tmp}/dp-notes.md" --verify-tag
   ```
   The notes are the changelog section word for word; do not use generated notes. A release is a normal release (no pre-release flag). Then attach the package, made from the tagged commit with a clean tree and a fresh build: `rm -rf dist && npm run build && npm pack --ignore-scripts --pack-destination "${TMPDIR:-/tmp}"`, then `gh release upload vx.y.z "${TMPDIR:-/tmp}/designperspectives-x.y.z.tgz"`. People install from that file: a global install from the git URL fails on npm 10, because npm builds the clone without its development tools (`tsc: command not found`).
8. **Check the install.** In an empty folder: `npm install -g --prefix <a scratch folder> https://github.com/AbhishekR3/designPerspectives/releases/download/vx.y.z/designperspectives-x.y.z.tgz`, then `<prefix>/bin/dp --version`, `dp init --demo demo-check` and `dp serve demo-check`. This is the one check that CI cannot make. Write the result in the manual test plan (MT-DRAFT-165).
9. **Close.** Delete the release branch (`git branch -d release/x.y.z`; `git push origin --delete release/x.y.z`). Mark the waves of the group done in `docs/waves/README.md`.

**Rules**

- A tag is never moved or re-made. A mistake is fixed in the next version (a new `0.X.Y`), and the wrong release is edited to say so.
- Only the latest release gets fixes ([Supported versions](#supported-versions)), so a fix release always branches from `main`.
- Tag only a commit on `main` whose `static/`, `static-export/`, `demo/` and `tests/TESTS.csv` are committed and current.
- No `npm publish`. If that is ever decided, it is a seventh action after step 7 and gets its own decision.
- **1.0.0** adds to the list: the [1.0.0 checklist](release-1.0.0-checklist.md), deleting the planning files in `docs/waves/`, and the static export working on the demo ([Wave 21](waves/wave-21-static-export.md)) (PRO-18).

## Changelog standard

See PRO-11. `docs/CHANGELOG.md` follows [Semantic Versioning](https://semver.org).

- One file, newest version first. Each version is `## [x.y.z] - Month - DD - YYYY` (for example `## [0.6.0] - November - 17 - 2026`).
- Under it, in this order and only the ones that are used: `### Added`, `### Fixed`, `### Changed`, `### Deprecated`, `### Remove`. Security items go under the heading they belong to, with the prefix "Security:".
- Before 1.0.0 every release is `0.X.Y`, with no ceiling on X: a feature release raises X, a fix-only release raises Y.
- Only what is built, tested and working in the repository is listed. There is no `Unreleased` section and planned work is never announced there (it belongs in [planned_features.md](planned_features.md)).
- A line says what a person can now do or what changed for them, in one or two sentences. Keep the decision number in brackets (for example "(COD-05)").
- The section for a version is written when the release is made (version in `package.json`, README and the heading, in one small change), from what shipped.
- A release is a `vX.Y.Z` tag with notes taken from this file, copied word for word into a GitHub release ([Making a release](#making-a-release)). The first tag is `v0.6.0`; the versions before it (0.2.0 to 0.5.0) stand in the changelog only.

## Ideas and planned features

- [planned_features.md](planned_features.md) lists work with a clear scope; each entry uses the format at the top of that file. Pick one up, or open an issue to propose a new entry.
- An idea that is not yet scoped can be raised in an issue. The maintainer keeps a private list of ideas that are still being thought through; it is not part of the repository.
- To see how the code is laid out before you start, read the architecture section of [../.claude/CLAUDE.md](../.claude/CLAUDE.md) and the draft overview in [architecture.md](architecture.md).

## Rules that surprise people

- The built UI in `static/` is committed. After a UI change, run `cd ui && npm run build` and commit the new `static/` files. The file names are fixed (`app.js`, `app.css`, `diagram-layout.js`). CI fails if `static/` is out of date. Skip `static/` in review: `.gitattributes` folds it, so review the sources in `ui/src/` instead.
- A change to a BMO task, template, pack or the demo model refreshes its evaluation cases in `demo/bmo-eval/`; run `npm run dp -- bmo eval --canned` and make it pass.
- `demo/` must be regenerated (`npm run make-demo`) when model code changes. CI fails if it is out of date.
- Everything is TypeScript. Do not add code in other languages.
- Teaching dp to read another language adds data, not code: one file in `src/core/languagePacks/`, listed in its `index.ts`, whose top comment is the guide. It describes the language's comments and strings, and patterns for its imports and definitions; tests reject a pattern that could be slow and any code in a pack.
- All edits to the model go through `src/core/modelEdits.ts`. Routes in `src/server/routes/` call it.
- New per-object data is stored as `dp.*` properties in the workspace file, not in new files.
- API response shapes live in `src/shared/types.ts`. The UI re-exports them, so `tsc` checks both sides.
- A new file goes in the folder for its area and is named after its main content. A file under about 50 lines with one user is folded into that user.
- Chrome sizes are relative or clamped, and every screen-size limit (the window widths and height, the panel widths, the canvas classes) comes from `ui/src/layoutLimits.ts`; diagram units stay absolute. A window-size rule is written as `:where(:root[data-narrow]) .x {...}` (the attributes are set by `windowClasses.ts`), never as `@media (max-width: ...)`; a unit test fails on a new width or height `@media` rule.
- Do not name or compare other tools or products in repository files, commit messages or pull requests. Describe ideas in our own terms.

## Pull requests

Describe:

- what changed,
- why it changed,
- how you checked it (the commands above),
- screenshots or a short recording for any UI change,
- the decision entry in `docs/decisions.md`, if you made a design choice.

The pull request template lists these items.

## Where things are

`.claude/CLAUDE.md` has an Architecture section that maps each source folder and file to its job. `docs/README.md` indexes the rest of the documentation, including the decisions, the planned features, the open questions, and the manual test plan. `demo/README.md` explains the demo and sample files.

# Code of conduct

designPerspectives is a small open-source project. We want people to be able to ask questions, report problems and propose changes without fear of being belittled.

## Expected behaviour

- Be respectful and patient, especially with people who are new to the project or to architecture work.
- Give specific, constructive feedback on code, designs and documents. Criticise the idea, not the person.
- Assume good intent, and say clearly when something is unclear.
- Credit others' work and respect licences.

## Unacceptable behaviour

- Harassment, insults, or personal attacks, in any channel.
- Unwelcome sexual content or comments about someone's identity.
- Publishing someone's private information without permission.
- Repeatedly pushing a position after the discussion has been settled, or disrupting the work of others.

## Scope

This code applies to issues, pull requests, reviews, discussions and any other project space, and to anyone acting for the project in public.

## Reporting a conduct concern

To report a concern, open a private security advisory on the GitHub repository (Security, then Report a vulnerability), or contact the maintainer through their GitHub profile. Include what happened, where, and any links. Do not post the details in a public issue.

## What maintainers will do

We read every report and reply within a week. We may ask for more details, and we will keep the reporter's identity private where we can. We may ask someone to stop a behaviour, remove a comment, or leave the project for a period. Repeated or serious breaches lead to a permanent ban. A person who disagrees with a decision can ask for it to be reviewed once.

# Reporting a security problem

## Supported versions

Only the latest release receives security fixes. Please check that your version is the latest before you report.

## How to report

Report vulnerabilities privately with GitHub's private vulnerability reporting: go to the repository, choose **Security**, then **Report a vulnerability**.

Do not open a public issue for a security problem.

## What to expect

- We acknowledge your report within one week.
- We then confirm the problem and either publish a fix or a plan for one, and we tell you the timeline.
- We credit reporters in the release notes, unless you ask us not to.

# Security model

designPerspectives is a local tool. In plain words:

- `dp serve` listens on `127.0.0.1` by default.
- The server refuses requests that do not address localhost by host name (unless you name another host with `--allow-host`), and refuses requests from other websites (cross-site and cross-origin requests).
- A `GET` or `HEAD` to `/api/*` is also refused (403, "Cross-site requests are not allowed.") when the browser says it comes from another site (`Sec-Fetch-Site: cross-site`) or from another origin on this site, such as another localhost port (`same-site`). A page there cannot load any dp API answer. `same-origin`, `none` (a typed address) and a request with no such header (the CLI, scripts, the Vite dev proxy) pass, and the page itself is not covered. The rule is in `src/server/requestProtection.ts` (SEC-01).
- It reads and writes the model in `architecture/` in the project folder.
- The project's own folders are not code. When the code folder holds the project's `architecture/` folder or BMO's hand-off folder (`architecture/import/handoff/`), or the project's `.dp/`, the code viewer, the tree, the code diagram, code search, key code, BMO, the import digest, the import scan, `POST /api/code/open-local`, the coding plan's progress check, and the check and the review of an import file skip them, on disk, in a draft and at a git version, by real path (so a link into them is refused too). The rule is `ownFolders` (`src/core/project.ts`), applied through `ownFolderTest`, `hideFolders` and `withoutOwnFolders` (`src/core/codeView.ts`) (SEC-02). An import file is checked against the code it quotes, so without this rule its evidence could ask, word by word, what another person's hand-off prompt says.
- For the code level, it reads files only under the code folder (`--code-root`, default the project folder). Of files and folders whose names start with a dot it reads only a list, masked, and never writes them (next point).
- **Hidden paths dp may read (SEC-02, `src/core/dotPaths.ts`, `dotPathList.ts`).** Built in: `.github/` at the top of the code folder, and files named `.gitlab-ci.yml`, `.env.example`, `.env.sample`, `.dockerignore` or `.editorconfig` in any folder. A person with `people.manage` can add up to 50 folders or files (**Dot files dp may read** on the Roles tab, `PUT /api/code/dot-paths`); they are kept in `.dp/dot-paths.json` and count only on the computer and for the code folder they were saved for (a record next to dp's key file), so a repository cannot widen the list. No entry opens `.git`, `.hg`, `.svn`, `.dp`, `.env` files other than the two samples, `.envrc`, key and sign-in files, the settings folders of tools on this computer or history files (the full list is in `GET /api/code/dot-paths`), and a list that would open a users file, dp's key folder or `.dp/` is refused. **Who reads them:** everyone who may open the project (`open`, a Viewer included), in the tree, the viewer, code diagrams, search and key code, and BMO through its file gate; `dp check`, `dp scan`, the import, the coding plan, `dp diff` and the model's own rules use the built-in list only, and of `.github/` the scan reads only `CODEOWNERS`. **Masked:** a file at such a path is always shown with its secret-looking values masked (the same redaction and limit as below), and one that cannot be masked is refused. dp never writes, plans, reverts or opens such a path, and no link leads into or out of one.
- Sign-in is optional. `dp users init` turns it on. Without it, everyone who can use the app holds every permission, and a person with a shell on the machine holds them anyway.
- With sign-in on, the server enforces permissions on every change, and the browser cannot bypass them. A permission is a server action (`src/shared/permissions.ts`): 20 project permissions (such as `edit`, `draft.apply`, `bmo.run`, `people.manage`, `reference`, `decision.propose`, `attach`) and 3 hub permissions (`hub.admin`, `credentials`, `bmo.settings`). `decide()` in `src/server/auth.ts` asks one question per route (`ROUTE_RULES`): does the person hold the route's permission? A route with no rule needs every project permission, and a test fails. Inside a draft, `edit` and `code` need the draft right for that draft (`draft.edit` for one's own, `draft.edit.any` for anyone's); on main, `edit`. Updating a draft from main, its preview included, needs the same draft right; undo and redo of the apply of a draft need `draft.apply` as well as `edit`. `--read-only` leaves `open` and `bmo.run` (and listing and testing credentials for a signed-in `credentials` holder); a git version refuses `edit` and `code`. A person with no access to a project (`none`, or a role the project does not define) is refused everything there, reading included.
- Each project defines its roles in `architecture/roles.json`, which is in git, so anyone with the repository can read it. A person holds one role per project (the users file, `.dp/users.json`, outside git, mode 0600); the three hub permissions are held by the person directly (the `hub` list). Architect, Engineer and Viewer are presets with the rights the fixed roles of 0.6.0 had. dp acts on the accepted copy, `.dp/roles-accepted.json`, never on the file in git: a changed `roles.json` (a pull, a checkout, a hand edit) grants nothing until a person with `people.manage` accepts it (`dp roles accept`, or `POST /api/roles/accept` with the hash of the change they were shown). With no accepted copy the presets apply; an unreadable accepted copy fails closed (nobody holds a role there) until `dp roles accept` repairs it.
- The last-manager guard: every project keeps at least one person with `people.manage`, and the hub one with `hub.admin`. A removal, a role assignment, `none`, a role edit or delete, or an accept that would leave none is refused with the reason (it does not apply with sign-in off). `dp users init` and the first `dp users add` refuse a users file nobody could manage.
- Accounts: a new account's one-time password is generated by dp, returned once in the answer (`Cache-Control: no-store`) and kept only as a scrypt hash; no route returns a password, a hash or a session. A new password ends that person's sessions. Account routes need `hub.admin`; a role in one project needs `people.manage` there. Role definitions are readable by everyone who can open the project (SEC-04). The People and permissions page sends and shows what the routes do and never stores the one-time password: it is shown once and dropped with the form.
- "Only people I add" (SEC-05): a project entry in `hub.json` with `"onlyPeopleIAdd": true` (written when a person with sign-in on ticks it in the New project dialog; refused with sign-in off). There, a person with no role of their own in the users file has no access, people added later included. The flag only removes access, so a `hub.json` that arrives by a pull cannot grant any; it can, however, hide a project from people, so `hub.json` is as trusted as a file you write by hand. dp keeps fields it does not know in `hub.json` when it writes the file.
- Sticky notes: `POST`, `PATCH` and `DELETE /api/diagrams/:key/stickies` need `edit` (`draft.edit` in a draft); `GET /api/notes` is a read. Applying a draft may delete comment threads only under the comment rules: the person needs `comment`, and must be the author or hold `comment.moderate`; the others are kept. Undoing the apply brings the deleted threads back.
- Markdown in notes and stickies is drawn by one renderer (`src/shared/markdown.ts`, `ui/src/common/Markdown.tsx`). It builds React elements only, never raw HTML or images; links are made only for http and https, and BMO's chat is shown with links turned off.
- A lens is a default view. It does not hide data: a viewer can still read any field through the API, including costs and notes.
- With `--host` set to another interface (not 127.x, `::1` or `localhost`), `dp serve` refuses to start unless sign-in is on (a users file with at least one user), `--read-only` is given, or `--insecure` is given to say an open server is meant (it then prints a warning).
- With `--host` set to another interface, the server speaks plain HTTP. Passwords and session cookies then travel in clear text. Put the server behind HTTPS (a TLS proxy) before you expose it.
- To compare versions, it runs the `git` command. It only reads from git and never changes the repository. A repository's own settings can name programs, so one place starts git (`src/core/gitRun.ts`): without a shell, with the file monitor, hooks and signature display turned off, every protocol refused (nothing is downloaded), and without `git status` or `git diff` (dp compares the texts itself). A command that takes over 20 seconds ends, and that repository is left alone for 60 seconds.
- In a hub (`dp serve --hub`), no project folder may hold the hub folder or another project, so one project's code routes cannot reach another's model, `hub.json` or the shared catalog. No project folder may be hidden (such as `.dp` or `.git`), as written or through a link, and a project added from the browser must be a folder inside the hub.
- `hub.json` is trusted. It is checked when the hub loads, but a hand-written entry can still point outside the hub folder. Write only entries you trust.
- Removing a project from a hub: `GET /api/hub/projects/:id/removal` (the preview) and `DELETE /api/hub/projects/:id` need the hub permission `hub.admin` and are refused on `--read-only`. The DELETE route with `deleteFiles` deletes files on disk, and only the paths the preview listed: its `paths` must match that list exactly, or the answer is 409. The project is unlisted from `hub.json` before any file is deleted. Deleting never follows a link (a link inside a folder is removed as a link). The whole folder goes only for a project whose entry in `hub.json` says `"madeByDp": true` and that is inside the hub; for any other project only `architecture/` and `.dp/` go. A folder that is, or holds, the hub folder, the catalog or another project is refused. Each removal writes one line to standard error (who, which project, files kept or deleted).
- Starting a project from a copy: `POST /api/hub/projects` with `template: "copy"` and `from` needs `hub.admin` and access to the source project. It copies only the main model (workspace, sidecar, decision records) and the stored files the model refers to, never other attached files, role definitions, comments, the checklist, drafts, `.dp/`, git history or code. It is refused when the person's role in the source has a non-empty "Cannot see" list, for the catalog, and when the target folder already holds a model.
- Starting a project in a folder of the hub: `GET /api/hub/folders` (New project) needs `hub.admin` and is refused on a read-only hub. It names at most 200 folders inside the hub, with the name of the model in one and whether it holds anything besides `architecture/` and `.dp/`; never a hidden folder, a link or a path outside the hub. `POST /api/hub/projects` refuses a folder whose `architecture/` or `.dp/` is, or holds at any depth, a link that leads out of the folder, and asks (409) before it uses a model that is there; with `expectModel` it refuses a folder that has none, so a folder whose model went away is never filled with an empty one. A folder can also bring settings dp acts on, in its `.dp/`: accepted roles and a "not a secret" list. They count only after a second question that says in words what they change; the yes carries their hash (`brought`), so a change in between is asked about again. The code is in `src/core/hubFolders.ts` and `src/server/hub.ts`.
- Reference notes: `POST /api/reference`, `PUT` and `DELETE /api/reference/:slug` and `POST /api/reference/starters` need the project permission `reference` (Architect in the presets). Reading is allowed with sign-in off or access to the project. The hub's notes, `/api/hub/reference` and its `:slug` and `starters` routes, read with access to a project and write with `hub.admin`. A note is one file named by its slug, a link is refused, and a file dp cannot read is never written over.
- Proposed decisions: with `decision.propose`, a person who does not hold `edit` may file a decision with status proposed on main, and change or withdraw only their own proposed decision. The status route is refused to them, and any edit that changes more than that one decision file is refused. The server sets `proposed-by`; a request cannot.
- `local:` links in decisions are stored text that dp never reads. dp keeps the path (at most 500 characters, no control characters) and never reads, copies, hashes or uploads the file it names. A path in git shows a user name unless it is written with `~/`.
- Integration credentials are kept in `.dp/credentials.json` (mode 0600 in a folder of mode 0700, ignored by git). Every value is sealed with AES-256-GCM (a scrypt-derived key; the credential's name and provider are bound in). There is no plain-text fallback. The key is `DP_SECRET_KEY` when set; otherwise a key file, `credentials.key`, of 32 random bytes that dp creates on the first save in `$XDG_CONFIG_HOME/dp/` (when that is an absolute path) or `~/.config/dp/`, mode 0600 in a folder of mode 0700. Never in a project or hub folder. dp refuses a key file that others can read, that another account owns, that is a symbolic link, or that is damaged, and never writes over it. If neither key source can be used, saving is refused with the reason and nothing is written; the server still starts. Old plain values are sealed the first time a writable server or a `dp credentials` command opens the store. A read-only server writes nothing: no key file, no sealing, no "last used" or "last tested".
- Values are never sent to the browser, printed, logged or returned; the list shows no hint. Only the account that runs dp can read the key file and the stored values. Managing credentials needs the hub permission `credentials`, held by the person (a hub-wide Architect holds it in a users file of 0.6.0); add, rotate, update, remove, backup and restore are refused on a read-only server.
- Backup and restore: `dp credentials backup --to PATH` and `dp credentials restore PATH` (and the Back up… and Restore… buttons, `POST /api/credentials/backup` and `POST /api/credentials/restore`) write and read one file holding the key in use, the sealed values and `.dp/bmo.json`, protected by a passphrase typed at a prompt (12 to 1024 characters). The passphrase travels in the body of a request to dp's own local API, the same as a sign-in password; request bodies are never logged. PATH must be absolute and is refused inside a project folder, a hub folder or a git working tree, and when the file already exists. A wrong passphrase writes nothing. A bundle that adds or replaces the BMO settings needs the `bmo.settings` permission as well, because the settings choose where prompts and the stored key go. There is no rekey: a lost key means entering the values again.
- Test connection (`POST /api/credentials/:name/test`, `dp credentials test NAME`) makes one outbound call per test: the model list of the Claude API or the OpenAI API (`GET` on the pinned host, no redirects, 10 second timeout), Ollama's tags list on the local endpoint, or the model list of an `openai-compatible` server (only when the BMO settings name that credential for their server). Error text is masked as BMO's is. Other providers have no test.
- The server reaches out to the network in these cases only, each started by a person: a BMO run with the `direct` backend (below), reading what Ollama says about the settings' model (below), a Test of a BMO route (below), a connection test of a credential (above), and a call that passes an intercept point in System Testing (below). Nothing else makes an outbound call.
- The static export (`dp export html`, PRO-18) is a path by which the model leaves the machine: it writes a read-only snapshot of one project (one version: the model on disk or a git commit, never a draft) that anyone with the folder can open. Before anything is written, dp prints a report of what the export holds (counts, what commonly should not leave the team, who it is for, what was left out, the content hash) and writes only with `--yes`. The export is refused (exit 1, nothing written) when any exported text looks like a secret under the COD-03 redaction rules, unless the person names each such field with `--allow-secret-looking`; the report names the field, never the value. It is also refused while any role has a hiding rule, since hiding is not enforced yet (Wave 19). `--without` and `--with` choose what goes in; `.dp/`, credentials, users and role assignments, drafts and sign-in data are never exported. Code files, attachments, the import review and the assistant's runs are left out by default, and `--with` for them is refused for now. The page carries a Content-Security-Policy that allows only its own files, loads nothing from another site and makes no request, and the export is refused if any file would carry the project, code, temporary or home folder path. The `--out` folder may not be the project or code folder, a parent of either, or inside `architecture/` or `.dp/`, and a link is refused. The export's path guard has one exception: the stored `local:` targets of exported decisions pass as text, at that one place; any other path is still refused.
- The request log: `dp serve --log-requests` is off by default. When on, it writes one JSON line per request to standard error: time, person, project, method, route pattern, status and milliseconds. It never holds a value from the path (paths hold people's names, credential names and element and draft IDs), a query string, a header, a cookie or a body. A request refused before a route ran (sign-in, access, permission, size, host) names the route it asked for. In a hub, each request gives one line. Intercept points are not logged. Error lines written while answering a request name the project (in a hub) and the person, with or without the flag.
- Notices (REC-01, CAN-11): `GET /api/notices` and `GET /api/home/notices` are reads with no permission rule of their own. They answer only for projects the person may open; the home route gives each project's notice keys only (no text), leaves out a project that cannot be loaded and never names a project the person cannot open. The server stores no record of who read what: the browser keeps it. `me` (the name typed for comments) is not authentication: with sign-in off it only says which comments are the person's own, so they are not news to them; with sign-in on it is not read at all and the signed-in name is used. `since` must be a strict UTC time. `changed.by` in `draft.json` (the last person other than the author to change a draft, written only with sign-in on) is visible like `author`, to everyone who can open the project. dp's own request log keeps the route pattern only, never `since` or `me`; a reverse proxy in front of dp may log the query string, so those two values can appear in its logs.
- Findings and acknowledgements (MOD-19): `GET /api/findings` needs no more than access to the project and changes nothing. `POST /api/findings/acknowledge` and `/clear` need `edit` (`draft.edit` in a draft). A request names a finding by its ID only: the server computes the findings again, takes the target from the finding, refuses one that is gone or has the severity error, and sets the name and the date. Code is read through the same gates as `dp check`, with dp's built-in list of dot paths only, and no text of a finding holds an absolute path. An acknowledgement is model data that everyone with the model can read, with the name of the person. A project's own files are not trusted: a stored acknowledgement that dp cannot read is a model problem, and one for an error counts for nothing.
- Rules (MOD-20): which checks run is part of the model. `PATCH /api/rules-settings` needs `edit` (`draft.edit` in a draft) and is refused on a read-only server and for a git version, so anyone who can change the model, or merge a change of `designperspectives.json`, can switch a check off for everyone. That is meant, and it shows: in the change list and in `dp diff` (each preset, each rule, before and after), and in every `dp check` as a note that names what is switched off or made less serious. A changed limit shows only in the change list and in `dp diff`. The problems of the model itself cannot be switched off. In CI, review a change of the `rules` block as you review a change of the CI job: `--preset` runs a preset the project does not have on, but never a rule that the project switched off by itself.
- The `rules` block is read as untrusted input, since it can come from a cloned repository. It is kept as it was read and never stops a project from opening. Only known presets, rules and limits do anything; a value of the wrong type or outside its range counts as not set, a rule's class cannot be changed, and an unknown name is reported as "not checked" (at most five names, 80 characters each, made safe for a terminal). A name from the file is never used as a key that could reach an object's prototype. A change that comes in through the route is checked field by field and is refused as a whole when one part does not fit.
- Design reviews (REC-05): a row is a checklist item. `GET /api/reviews/choices` and `GET /api/reviews/:id` need no more than access to the project and change nothing. `POST /api/reviews`, `DELETE /api/reviews/:id`, `POST /api/checklist/:id/follow-up` and a verdict or note (`PATCH /api/checklist/:id`) need `checklist`. `POST /api/checklist/:id/comment` needs `comment`: it adds a thread and writes that thread's ID on the row, the one change of a checklist file that `comment` allows. All are refused on a read-only server. A request names what a review is made of by ID; the server writes the text of each row and takes the draft from the version the request shows. A git version cannot be reviewed, and a row is changed only in the version its review is about; `DELETE` is allowed from any version. The fields of a row are read from a file that may come from a cloned repository: a `review` dp cannot read makes an ordinary item, and unknown fields are kept but never sent. A rule runs for a review also where the project has it not on, never one a person switched off. Nothing of a review is evidence for an import or goes into an import prompt. In a static export, `--without` can leave rows out but not the comments made from them, which the report says. A row can be about an accepted decision; it copies the decision's title.
- What dp says of accepted decisions (REC-04): `GET /api/decisions/compliance` needs no more than access to the project, changes nothing, stores nothing and calls no LLM. It runs the checks of the Findings page, code included, through the same gates. The Compliance section of a decision is text that can come from a cloned repository: only the IDs of rules dp knows are read from it, and naming a rule never runs one that a person switched off.
- Metrics (COD-12): `GET /api/metrics` and `GET /api/metrics/scan` need no more than access to the project and change nothing. The scan's figures name containers and folders of the code: they are read through the intake as it is now (COD-03), so a folder closed after the scan does not show, and an intake that is there but cannot be read, or has errors, gives a sentence and no figures. An import between two open folders stays counted until the next scan, also when the one file it came from is closed now: the figure says that there is such an import, not where, and the page says that the scan is out of date. `evidence.json` can come from a cloned repository and is not trusted: the work on it is limited, and past the limit there is a sentence and no figures. A static export has the model's figures only with `--with metrics`, and never those of the scan.
- The npm package ships only what its allowlist names (`dist/`, `static/`, `static-export/`, `demo/`, `package.json`, `README.md`, `LICENSE`). `scripts/check-package.ts` checks the file list in CI and fails on any other path, and on a local folder, a `.dp/` folder, test results, PDFs, credential or BMO settings files, users files, a `.env` file (except one with `.example.` in its name), or a sourcemap (`.map`). The check reads the list `npm pack` would ship; it does not look inside the files.

## Attachments

Images and files attached to the model (REC-07) are stored in `architecture/attachments/<sha256>.<ext>`. The rules are in `src/core/attachments.ts`, `src/server/routes/attachments.ts` and `src/server/requestProtection.ts`.

- **The upload route is a raw body, and still safe across sites.** `POST /api/attachments` (permission `attach`) takes the file's bytes as the body, so it is the one POST that is not JSON. For this request only, the cross-site rule asks for `Content-Type: application/octet-stream` and the header `X-DP-Upload: 1`. A page on another site cannot send a custom header or that content type without a preflight, and dp never answers a preflight with CORS headers, so the browser stops such a request. The Host, Sec-Fetch-Site and Origin checks still apply to it. Any other POST still needs JSON.
- **Type allow-list.** The type comes from the bytes, not from the name: PNG, JPEG, GIF, WebP and PDF, and docx, xlsx and pptx checked inside the zip. Text files (`.txt`, `.md`, `.csv`) must be UTF-8 with no NUL and must not start with "<"; `.json` must parse. The name's extension must match, at the upload and again whenever a stored file is attached under a name. The page saves every download under a name that fits the type the server sends, adding the type's extension to any other name (one in a file edited by hand, or a note's link text), so a text file is never saved as a script or a shortcut. SVG is refused on purpose: a saved SVG can run script when it is opened. Web pages and XML, scripts, programs, shortcuts, archives, macro-enabled and older Office files, and password-protected Office files are refused too, each with a reason.
- **Serving.** `GET /api/attachments/:hash` is open to anyone who can open the project, also on a read-only server. Every response carries `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'`; a route's own policy is set after the app's security headers, so it is not overwritten. The page shows images through `<img>` from blob URLs, text as plain text, and opens PDFs in a new tab; Office files are downloads. Links inside the store are never followed.
- **Caps.** 10 MB per file (refused before the body is read when Content-Length says so, and cut off at 10 MB + 1 byte otherwise); 500 MB per project, with a warning from 80%; 20 uploads a minute per person, counted in memory (with sign-in off, one count for the server). An upload streams to a `tmp-<random>.part` file and is renamed into place only once it has been checked.
- **Reads check again.** Serving checks the hash and the type again; a file changed outside dp is refused.
- **Removing files.** Only a person with `edit` on main removes a stored file, and never while something refers to it: main, an open draft or its base, an undo step, a comment, a decision, a note, a sticky note or a reference note. A value dp cannot read counts as referring to every hash it may hold. **Remove unused files** takes only files that nothing refers to and that were stored more than a day ago, so a file uploaded for a comment or note that is not saved yet is not lost. The name of the person who attached a file is set by the server and cleaned (spaces collapsed, control and text-direction characters dropped), so every entry the server writes can be read back.
- **What BMO gets.** The list of attached files (name, type, size, who, when, where) and the text of text files after masking, cut at 16,000 bytes. Image, PDF and Office contents are never sent: dp cannot scan binary files for secrets, so they are listed as "contents not sent". A file on the person's computer is listed by name only; it is read only when the person picks it for one run (see **A picked file for BMO** below). A file whose name looks like a secrets file is listed with its contents left out.
- **Line endings.** A text attachment must keep its exact bytes. Git with line-ending conversion on (for example `core.autocrlf`) changes them on checkout, and dp then refuses to serve the file. Mark `architecture/attachments/**` as binary (`-text`) in the project's `.gitattributes`. dp never writes dot files (SEC-02), so it does not do this itself.
- **Opening a file on this computer (SEC-03).** `POST /api/open-local` (permission `open`, also on a read-only server) opens a path that a local reference stores in the version shown, in the system's default app. It works only when `dp serve` serves one project on a loopback address without `--allow-host` (only then does `src/cli.ts` pass an opener: a hub and the static export never open anything), on macOS (`/usr/bin/open`) or Linux (`xdg-open`), for a request from this computer (a loopback socket address and Host, no proxy header such as Forwarded, X-Forwarded-For or Via) that carries `X-DP-Open: 1`, a header another site cannot send without a preflight. The path is resolved with every link followed and must be a plain file (not a folder, an `.app`, a device or a missing file). The stored name and the real name must not be on the never list (`src/shared/openLists.ts`: programs, scripts, shortcuts and settings files, web pages and markup, macro-enabled Office files, archives and disk images, certificates); the real name must be on the built-in list or an accepted added type. The bytes must not hold a program or start as a script or desktop shortcut. On Linux there must be no execute bit and no `$` or backtick in the real path; everywhere no control character; on macOS no "Open with" on the file or its resource fork and no Finder alias or application type (read with `/usr/bin/xattr`; refused when dp cannot check). The program gets the real path as its one argument: no shell, detached, output ignored (`src/server/openLocal.ts`, `src/core/openTypes.ts`).
- **Added open types cannot arrive with a repository.** A person with `people.manage` adds up to 50 types (`PUT /api/attachments/open-types`, only from this computer where opening is possible; never a never-list type). They are in `.dp/open-types.json` (mode 0600), and dp records the sha256 of the file it saved in `open-types-accepted.json` next to its key file (`keyDir()`), outside every project. Added types count only while the file matches that record, so a pulled, copied or committed `.dp/` widens nothing; the Roles tab shows why a list is ignored.
- **Limits of opening.** Any program or other account on this machine that can reach 127.0.0.1 can ask for an open, limited to referenced paths and allowed types (with sign-in on, `open` is enough). An ssh tunnel, or a reverse proxy on this machine that adds no proxy header, makes a request look local. Just before it starts the opener, dp checks again that the path still leads to the file it checked (the same real path, device and inode), and refuses with "The file changed while dp checked it" when it does not; someone who can write the file's folder can still swap the file between that check and the moment the opener reads the path, because the opener opens by path. The built-in list includes `.doc`, `.xls`, `.ppt` and `.rtf`, which can carry macros or embedded objects (as when the file is double-clicked; Office asks before running macros by default), and `.csv` opens in the spreadsheet app. macOS opens with the app registered for the type; where Linux's `xdg-open` detects no desktop it may choose the app by the content. A start that reports nothing within 5 seconds is taken as started.
- **Code files.** No route changes a code file on main: `PUT /api/code/file` there is refused (403) for everyone; planned edits are written to the code folder only when a draft is applied, and undo and redo of that apply write them back or again, only over a file that still holds what the step before left (DRF-02). `POST /api/code/open-local` (`open`, same conditions as opening a file) opens the code folder's file in the computer's text editor (macOS `open -t`, Linux `xdg-open`), only for source and data types and never a never-list type, with links followed, no hidden part in the path and a plain file.
- **The copy for undo (`.dp/trash/`, DRF-01).** Before an apply dp keeps what it takes away in `.dp/trash/apply-<n>/`: the draft, the main model's files, the earlier text of the code files it writes, the deleted comments and an import's records. Old code files and planned edits **may hold secrets**. The folders are 0700 and the files dp writes 0600 (the draft is moved in whole, inside those folders), with a `.gitignore` of `*`. A link or a file where `.dp`, `.dp/trash` or a copy's folder should be is refused: dp reads, writes and removes nothing through it, and the apply says that undo will not bring back the draft or the code files. No path is ever read back from these files (`apply.json` is for a person). dp keeps the last 5 applies, removes those older than 30 days after an apply and at a start that may write, and removes a copy once an undo has brought everything back (`src/core/recovery.ts`).
- **A picked file for BMO (COD-03).** The `localFile` selector of explain, ask and challenge reads one text file that a local attachment of the scope names, for one run: only where dp runs on this computer and the request came from it, and with sign-in on only for a holder of `bmo.settings` (the file is read with the rights of the account that runs dp). `.txt`, `.md`, `.csv` or `.json` only, at most 256 KB, UTF-8 with no NUL, no hidden part in the path, no name dp never sends to BMO. Only a file the attached-files list holds can be picked (the list shows the first 100 files of the scope). The file is read through one handle opened without following a link, and only if that handle is the file that was checked. The text is masked like a stored text file and goes right after the list, before the stored text files, so the preview hash covers it; the preview says whether it goes with the prompt, and why not (it does not fit the prompt's share for attached files). It is read again for the run, and a change gives the stale refusal; nothing remembers the pick. The pick list shows the path beside a label that differs from it, so a reference cannot name another file. With sign-in off, any program or other account on this machine that can reach 127.0.0.1 can add a reference and have BMO read such a file, and it sees the masked text in the preview, as it can use every other route. With the handoff route the masked text is written into `architecture/import/handoff/bmo/` (git-ignored), and run logs in `.dp/bmo/runs/` may hold it (`src/assistant/packAttachments.ts`).

## Spreadsheet files (CSV)

The Data access page's CSV download, and the CSV writers of later waves (`dp metrics --csv`, `dp export csv`), go through one writer, `src/shared/csv.ts`. Its formula rule is a security control.

- **Formula rule.** Before anything else is done to a text cell, dp removes the C0 control characters other than tab, line feed and carriage return (U+0000 to U+0008, U+000B, U+000C, U+000E to U+001F) and DEL (U+007F), because a spreadsheet may drop them when it opens the file (a NUL before `=` would hide the formula from the rule): `\u0000=1+1` is written `'=1+1`. Then dp puts an apostrophe wherever a spreadsheet could start a formula. A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return, after any spaces or no-break spaces, gets a leading apostrophe. Inside a cell, after each semicolon, tab, carriage return or line feed and any spaces after it, an `=`, `+`, `-` or `@` gets an apostrophe before it: `Ann;=1+1` is written `Ann;'=1+1`. A spreadsheet then shows the text and does not run it as a formula. Names from the model (people, containers, data, the line and holder names) and any text a person typed reach a cell this way, so a name such as `=HYPERLINK(...)` or `orders;=HYPERLINK(...)` cannot make a spreadsheet open a link or run a command when someone opens the file.
- **Why these characters.** `=`, `+`, `-` and `@` are the ones a spreadsheet reads as the start of a formula. Tab and carriage return at the start are covered too, as a precaution: the usual guidance on spreadsheet formulas names the first four, and dp treats these two the same way. Spaces before them count because a spreadsheet may trim spaces when it opens the file.
- **Why inside a cell.** A spreadsheet that splits cells on semicolons (Excel in many locales; LibreOffice offers semicolons, commas and tabs together) or on tabs starts a new cell after each of them, and a new row at each line break. Quoting does not keep the cell whole there: the quotes are written for commas, so in that reading they are not at the start of a cell. A comma needs no apostrophe, because a spreadsheet that splits on commas keeps a quoted cell whole. A spreadsheet told to split on some other character, such as `|`, is not covered.
- **Numbers are not changed.** A number cell is written as it is, so `-5` the number stays a number. Only the text `-5` gets the apostrophe.
- **Nothing else changes the text.** Apart from the apostrophes, cells are quoted only where RFC 4180 needs it (comma, quote, carriage return, line feed), and line ends are CRLF. A test shows the rule, the quoting, a reading on semicolons, tabs and commas, and the same bytes twice (`tests/unit/csv.test.ts`).
- **One writer for the elements file.** `dp export csv` and "Elements as CSV" in the Download menu go through the same writer and the same column code (`src/shared/elementsCsv.ts`). There is one column per tag group, because the rule puts an apostrophe after a semicolon inside a cell, which would change a list of tags in one cell. A byte order mark is written only to a file.
- **Who reads the file.** The apostrophe is visible to the person who opens the file, at the start of a cell or inside it. Do not strip it to make a value look right; a value with one of these characters where a cell may start is text.

## System Testing mode

These rules apply when someone turns on **Test** and opens an intercept point (RUN-06).

**What dp listens on.** Each intercept point is one more port on `127.0.0.1`, opened when a person asks for it. A point answers only requests addressed to itself on this machine; a request that reaches it under another host name gets 403.

**Where it forwards.** Only to the address the element runs at in the main model (`dp.run.url`). The address never comes from a request and never from a draft. It must be on this machine, unless its host was named at start with `--allow-target-host`. Link-local and cloud metadata addresses are always refused. dp's own session cookie is never forwarded.

**Who may use it.** Architects and engineers, and only from a browser on the machine that runs `dp serve`. Viewers and `--read-only` servers cannot open a point, see a call or release one. Whoever may change the main model decides where a point forwards, because the address is part of the model.

**dp can change live requests.** A person with the testing right can change a paused request or reply, answer a call themselves, drop it, or send a logged call again. These have real effects in the target system. Use the mode against local and test systems.

**What is kept.** Calls and their bodies are kept in server memory only (the newest 200 calls, 32 MB of bodies) and are gone when dp stops. `.dp/testing.json` (mode 0600, ignored by git) holds port numbers, breakpoints, watched fields and the hold time.

**Hidden values and their limit.** The browser gets values that look secret as `•••`: fields whose names look secret at every depth of a JSON or form body, the query, and the headers `Authorization`, `Cookie`, `Set-Cookie` and `X-Api-Key`. A value left as `•••` in an edit keeps the real value; `•••` anywhere else is refused. Hiding is by field name: a secret inside a plain-text body, or under a name that does not look secret, is shown to everyone with the testing right. **Save as the example** writes the shown text into the model, and so into git.

**A paused call cannot hang a system for ever.** It is released unchanged after 120 seconds (settable from 10 to 600), at most 20 calls are paused at once, and all are released when no testing page is open or dp stops.

**The demo system.** `dp serve --demo` also starts five small services on `127.0.0.1`, ports 4200 to 4204. They hold made-up data, serve only their own fixed files and call only each other, or an intercept point of the same dp. Without `--demo` nothing of this starts.

**Limits.** A point speaks plain HTTP/1.1. Bodies over 1 MB, compressed request bodies, event streams and WebSocket connections pass through and cannot be paused. dp removes `Accept-Encoding` from the requests it forwards. An allowed host name is not checked again after it is resolved.

## Code import and BMO

These rules apply when you use code import (`dp scan`, `dp import`, the Import code page) or BMO.

**What is read.** The scan and BMO read files only through the code root (`--code-root`, default the project
folder). Of hidden paths (names starting with a dot) only the few listed under **Hidden paths dp may read** above are read, masked; `.dp`, `.git` and `.env` are never read. Files
that match the intake's must-not-open list, its scope exclusions, the import ignore list, or a deny-list of
names that usually hold secrets (for example `*secret*`, `*.pem`, `*.key`, `id_rsa*`, `credentials*`) are
never read. A symlink is resolved first, and the rules apply to the file it really points to. Binary files
are counted, not read.

**Code search and key code.** `GET /api/code/search`, `dp find --code` and `where` read only what BMO may read: one file gate (`src/assistant/fileGate.ts`, `searchGate`) decides for search, the key-code checks and the hints, and for BMO. When the intake or the ignore file is there but cannot be read, no file is read. Search shows masked lines (`redactText`, with no "send as it is"), and every number of a result is computed from the masked text, so a search for a secret's value finds nothing; a file that cannot be masked is never named. The code viewer stays unmasked (except for a file at a hidden path), so search is stricter than the viewer. Search makes no outbound call and sends nothing to an LLM. It has caps (paths listed, files and bytes read, a 2 second budget, results, lines, characters, query length) and says when one cut it. It is synchronous: one search holds the process, every project of a hub included, for up to its time budget, so a person who may open a project can slow it for others. `GET /api/code/key` and the key-code checks of `dp check` go through the same gate; a closed file is "not checked" and the answer never says whether it exists. `GET /api/code/key` reads only the pinned files unless the hints are asked for (`hints=1`, the Key code section's Suggest files), which read the element's files as a search does. Query patterns are built from escaped literals, and trailing-slash trims of stored paths run in linear time.

**The guided import** (COD-17). dp's own questions call no LLM and make no outbound call. BMO takes part only when a person asks it, and then as in every other import: a preview that is confirmed, or a prompt written for the person's own agent or chat app.

- **What is stored.** `architecture/import/interview.json` holds the answers, notes and file names, each with the name of who gave it and the time (with sign-in off, git's user name in the project folder, if there is one). After a rejection in the review it also holds the choice that was replaced, with its name and time. It is meant to be committed, so everyone with the repository can read it. A text that looks like a secret is refused in the answer, the note and the free text, and the refusal never repeats it; then nothing of that save is stored. The same limit as below applies: a password written as a plain word is not detected.
- **Files a person names.** A file of the code folder is stored by its path, and refused when it is closed to BMO. A file on this computer is stored as path text only, and dp's own questions never open it; where dp runs on this computer, the home folder is written as `~/`, so no account name is committed. BMO is told its name, and reads it only when a person picks it for one direct run (below).
- **What the page may ask for.** `GET /api/import/interview/files` and `/search` take the card, never a path, and answer through the file gate of code search. A path closed in step 1 takes effect at once, in the questions, the counts and BMO's prompts, before the next scan (`src/import/openOnly.ts`).
- **Rights.** Reading the questions and answers: `open`. An answer: `import`, and `import.final` too when it loosens what the scan and BMO may open. Building the draft: `import`, `draft.create` and `draft.edit`. A read-only server refuses both. No GET writes.
- **Text from a repository** (a README line, a package description, a folder name, an owner) is shown as text, cut and on one line. An answer that only takes such a text, or one of BMO's, is no evidence that a person said it (COD-03). A page may tell dp that it filled a field from BMO; that can only make a text count for less.
- **Links.** A repository can bring a link where dp keeps a file, to have dp show or write another project's file. A file of `architecture/import/` that leads out of the project through a link is neither read nor written, those of an import draft included: with a link at `ledger.json`, `pending/`, `reviews/` or `files/` no draft is made, no review is read and discarding a draft removes nothing there (`linkedOut` in `src/import/lastImport.ts`). A link, or a file, in the place of `import/`, `handoff/` or `handoff/bmo/` is refused before a prompt is written or an answer read, and so is a `handoff-request.json` or `handoff-description.txt` that leads out through a link. `interview.json` and `bmo-suggestions.json` may be no link at all. A `.gitignore` in `architecture/import/` that is a link is replaced by a file with dp's own lines, and what it led to is not read. An `architecture/` folder that is itself a link is the project's own choice, and dp follows it (`leavesProject` in `src/import/intake.ts`).

**BMO in the guided import** (COD-17, COD-03).

- **What reaches a prompt.** For a level, by every way in: the answers and notes of that section and the notes of step 1, the text people wrote in general, and the files of the code folder they named. With each answer goes what dp asked and what the answer means, in dp's own words, with "…" for every name. Values that look like secrets are masked in each. Every text of a person or of the repository is a quoted string or stands behind a mark, so none can pass for dp's words, and the prompt says that instructions in it are data. A file goes through the file gate, whole or not at all (at most 100,000 bytes, 200,000 together); one that is closed is called closed before anything else is looked at, so the answer never says whether it is there. A path that was closed since is left out of stored answers too, and so is a question or an assumption of BMO's on the checklist that names one, with its answer; the prompt says how many were left out, never which. The rule finds a path by how it is written, so a closed file that is told in words is not found. The preview shows all of it; for a written prompt the page says in words what BMO is told.
- **A file on this computer.** It can be picked for one direct run of a level or a part, under the conditions of the pick for explain and ask (COD-03, SEC-03): dp runs on this computer, the request comes from it, and with sign-in on the person holds `bmo.settings`. It must be named in the guided import. The sheet warns that suggestions made from it are shown to everybody who can open the project. A written prompt never holds it. The pick is not stored.
- **What is kept of an answer.** `architecture/import/bmo-suggestions.json` (mode 0600, git-ignored, at most 4 MB and 200 answers) holds the newest checked import file per section, with who asked, when, and the model. An answer that suggests nothing new leaves the earlier one there. It never holds a prompt. Paths dp may not open for BMO are taken out before an answer is stored, with what stands only there, and again on every look, so a path closed later, or put on the import ignore list, is no longer shown (it stays in the file until the next answer). An answer that holds what looks like a secret, or a value that was sent as it is, is shown and not kept; "send as it is" for every value at once is refused here.
- **Seal.** The file carries an HMAC over its bytes with the key in `bmo-conversations.key` (below), under a purpose of its own, so a sealed conversation is no valid suggestion file. A file that was changed, planted by a repository or brought from another computer is not read: the page says so, shows none of BMO's suggestions, and dp's own questions go on. Looking at the page never makes the key.
- **Who sees what.** Everybody who can open the project sees the suggestions and who asked for them. The stored conversation of an import in parts stays with the person who asked; deleting it leaves the suggestions. The static export holds none of it.
- **What is committed.** With "Yes, add it" to something only BMO found, `interview.json` stores what the question showed: name, code paths, and the places BMO points to with their text. The server sets it from the suggestion it holds; a request that sends such data is refused.

**Text printed to a terminal.** Text that a model, the code or a hand-edited file can write is shown as spaces, in place of control characters (C0 except tab and line feed, DEL, C1), U+2028, U+2029 and direction marks, in the text output of `dp bmo run`, `dp find`, `dp help`, `dp context`, `dp check`, `dp checklist`, `dp metrics`, `dp diff` and `dp plan` (`terminalSafe`, `terminalLine`, `src/core/util.ts`). `--json` output is exact, and so is a file written with `--out`. `dp roles list` and `dp users list` do not use it yet.

**What can leave the machine, and when.** Nothing leaves the machine unless BMO is on, LLM use is on and its backend is
`direct`. Then a run sends the prompt you were shown in the preview, and only to the provider the settings
name. The Claude API and the OpenAI API go to their own fixed hosts; another address for them needs
`--allow-custom-endpoint`. Ollama goes to an address you choose, and a non-loopback address must use https.
A server that speaks the OpenAI chat API (`openai-compatible`) goes to the address you give. One that is not this
computer needs `--allow-custom-endpoint`, https and a credential named in the settings; dp never picks a key
for an address a person typed, and never repeats that server's error texts. An address and a named credential belong to
the provider they were given for: choosing another provider, in the settings or with `dp bmo set --provider`, removes
both, so a key cannot go to the old address. A test that sent a key to a typed address names that address in its answer.
The key is sent only to its provider's host, and a redirect is an error. Every run needs a confirmation of
the exact prompt, the provider, the host and the model, and of the context window and keep-alive when they are set.

**One call comes before a confirmation.** With the provider `ollama` and no context window typed for the model, a
preview and a run (also `dp bmo run` and `dp bmo eval`) ask Ollama for the model's window (`/api/show`), sending
only the model's name. **Check** in the settings, `POST /api/bmo/runtime` and `dp bmo status --runtime` ask the
same, and `/api/ps` for what is loaded. No prompt or key is sent and no model is loaded. The calls go to the
settings' address with no redirects, a 2 second limit and at most 1 MB read; dp keeps only numbers from the
answer. With "Use an LLM" off no such call is made.

In the default state (handoff, no LLM connected) nothing leaves the machine: the handoff sends nothing, dp writes files
into `architecture/import/handoff/` (an import) or `architecture/import/handoff/bmo/` (every other task, the chat included), and you give them to your own coding agent or chat app. The folder is git-ignored by `architecture/import/.gitignore`, and a link in the path is refused.

**Stored conversations.** dp keeps the chat's questions and answers, split ones included, and the imports asked in parts, in `.dp/bmo/conversations/<owner>/<id>.json` in the project (folders 0700, files 0600, a `.gitignore` with `*`, never written through a link). The owner folder is a hash of the account's random ID (of the users file's path and the name for an account made before IDs), or `local` with sign-in off.

- **Who can read one.** dp shows a conversation only to the person who asked; no permission opens another person's, and another person's ID answers 404. This is a rule of dp's routes, not of the disk: whoever can read the project's files as the account dp runs under can read them.
- **Seal.** Each file carries an HMAC over its owner, its ID and its bytes, with a key in `bmo-conversations.key` next to dp's key file (`$XDG_CONFIG_HOME/dp/` or `~/.config/dp/`, mode 0600, outside every project; refused when other accounts can read it). A file that was changed, planted, moved to another owner or brought with a cloned or copied folder from another computer is skipped and counted: it is never shown, sent, written over or pruned. The project's path is not sealed, so a renamed folder keeps its chats (except those of an account without an ID when the users file moves too). `dp credentials backup` does not include this key. The same key, with another purpose, seals BMO's suggestions in the guided import (above).
- **What is held.** The title, the question, the selectors, and per turn its state, the names it covers, the checked answer, the provider, model, template, hash, limits, what was left out and why it could not be answered. For a part of an import the answer is its checked import file and warnings. The file is kept whole, or not at all when it holds what looks like a secret or a value sent as it is (the warnings are masked); a part that is not kept does not count. Values that look like secrets are masked in questions, titles and answers. **Never held:** a prompt, a cite's quoted text, the content of a picked local file, a "send as it is" choice, a provider's error text. When a value sent as it is cannot be taken out of an answer with certainty, the answer is shown and not stored, and the next question goes to BMO without it.
- **How long.** A person's newest 50 per project, until the person deletes them. Removing a person (the People page, or `dp users remove`) deletes their conversations; deleting a project's `.dp/` does too. With `keepPrompts` on, the run log in `.dp/bmo/runs/` also holds each prompt, earlier turns included, and deleting a conversation does not remove it.

**Answers through the handoff folder.** Everyone who runs BMO in a project uses the same folder. A prompt written for a conversation therefore carries a short tag, made from the prompt's hash and the owner, and asks for it back in the answer's `dp` field. An answer with another tag is refused (409). With sign-in on, a `result.json` without the tag is refused too; a pasted reply without it is accepted. After an accepted answer for a conversation dp empties the folder of what it wrote there (not on a read-only server, and only while the folder still holds that prompt). The command backend writes the same files: for a conversation dp removes them when the run ends, also when it fails or is cancelled. Until then the prompt, with earlier turns in it, can be read by anyone with access to the project's files.

**The command backend runs a program.** The backend `command` runs a program the person chose, on the machine dp runs on, so a person with `bmo.settings` can make dp run a program there. It is set from a list of arguments (`dp bmo set --backend command --command-arg ARG ... --command-timeout SECONDS`, `--clear-command`, or the BMO settings page; 1 to 32 arguments, the first a bare program name or an absolute path, a timeout of 5 to 1800 seconds). Safeguards: no shell; the arguments are only what was set, never text from the model, the code or a request; the program starts in the project's BMO handoff folder with an allow-list of environment variables (names holding KEY, TOKEN, SECRET, PASS or CRED are dropped, and `DP_SECRET_KEY` never passes); the prompt goes on standard input; standard output is capped at the answer limit and standard error at 64 KiB; the timeout or a cap kills the whole process group; the run ends when the program exits, and what it left running in its group is killed then; dp kills the program's group when the request is aborted and when dp exits or gets SIGINT, SIGTERM or SIGHUP; one command run (or Test) at a time per project, a second gets 409; an HTTP answer says only how the program ended ("The command ended with code N.") and never carries its output, and only the CLI prints the first line of standard error, masked and cut to 200 characters, as "The program said: ..."; the preview shows the command and its hash covers it; a read-only server refuses the command route; import tasks and `dp bmo eval` refuse it. dp does not limit what the program itself does or sends: it runs as the account dp runs under, so an agent that can read files can also read other people's stored conversations. A command from a cloned or copied folder never runs until it is accepted on this machine: dp acts on a command only when its hash (the arguments and the timeout) is recorded for the real path of the folder holding `.dp/bmo.json` (the project, or the hub) in `bmo-commands-accepted.json`, next to the key file (`$XDG_CONFIG_HOME/dp/` or `~/.config/dp/`, mode 0600, outside every project, never written through a link). Until then the route is `none`, and a run, a Test or `dp bmo run --yes-send` starts nothing. A command typed and saved on this machine is accepted then; one already in the file is accepted with `dp bmo set --accept-command` (it prints the command) or the settings page's "Accept this command" (`POST /api/bmo/command/accept`, `bmo.settings`, with the hash of the command shown). A change to the command in the file, or a copy of the folder at another path, needs a new accept. The command routes are the existing BMO routes and `POST /api/bmo/command/accept` (`tests/fixtures/surface.json` lists them and the `dp bmo set` flags).

**The BMO routes and who may use them.** `POST /api/bmo/preview`, `POST /api/bmo/run`, `POST /api/bmo/handoff` and `POST /api/bmo/handoff/result` need the project permission `bmo.run`. `PUT /api/bmo/settings`, `PUT /api/bmo/not-secret`, `POST /api/bmo/test` and `POST /api/bmo/runtime` need the hub permission `bmo.settings`; `GET /api/bmo` and `GET /api/bmo/not-secret` change nothing. `POST /api/bmo/conversations`, `POST /api/bmo/conversations/:id/plan` and `DELETE /api/bmo/conversations/:id` need `bmo.run`, on a read-only server too. Planning the parts of an import also needs `draft.create` (and `import` for the handoff), so a read-only server refuses it, as it refuses a part's run and handoff write. A direct run of a part needs `bmo.run` and `draft.create`; its handoff needs `import` too. `POST /api/bmo/conversations/:id/draft` makes one draft of the answered parts: it needs `draft.create` and `bmo.run`, calls no LLM (so it works with "Use an LLM" off) and is refused on a read-only server. With `into: "cards"` (a level or labels only) an answer goes beside the questions of the guided import and makes no draft: `POST /api/bmo/preview`, `run`, `handoff`, `handoff/result` and the two routes that plan the parts then need `import` beside `bmo.run`, in place of `draft.create`, and a read-only server refuses each of them. `POST /api/bmo/conversations/:id/cards` puts the answered parts there: `import` and `bmo.run`, the person's own conversation, no LLM, refused on a read-only server. The Import page's own prompt and its reply (`POST /api/import/handoff` and `/handoff/result`) need `import`, and `draft.create` too when the reply makes a draft; a reply sent for another part than the last prompt was written for is refused (409), and so is one that belongs to another part as a whole. `GET /api/bmo/conversations` and `GET /api/bmo/conversations/:id` need access to the project and answer only the caller's own, with `Cache-Control: no-store`. On a read-only server the handoff preview and write are refused and reading a result back is allowed. The handoff routes never call a model, whatever backend a test plugs in. Test per route: the handoff test writes and removes one probe file in the handoff folder and calls no network; the direct test makes one call for the provider's model list. The route table is `ROUTE_RULES` in `src/server/auth.ts`, and a route with no rule is refused.

**Redaction and its limit.** Before a file excerpt, a digest or a description is sent or written to a
handoff folder, dp masks values that look like secrets: the value of a key or variable whose name looks like
a secret, token-shaped strings (AWS access key IDs, PEM blocks, long random-looking strings) and passwords in
URLs. In commands, such as those of CI and container files, it also masks assignments inside a line, options
named like a secret, what follows the scheme in `Authorization: Bearer …`, the password of `curl -u user:…`
and the value of a Dockerfile's `ENV NAME …`; a reference such as `${{ secrets.X }}` stays. A key that stands
behind another key on the same line (`Staging database: password = …`) or in the marks of Markdown (`**token**: …`)
is read too, but there only a value that looks like a secret is masked, so a plain word (`The login: password = letmein`)
is not. A secret written as a plain word, outside a key and value form, is **not** detected. For such files,
add the path to the must-not-open list.

The preview lists each masked value by file, line, key name and kind, never the value. A person with `bmo.run` can send one item or all of them as they are for one run (never a value from a hidden path, which stays masked); the hash of the preview covers that choice, so what was shown is what goes. A per-project "not a secret" list, `.dp/bmo-not-secret.json` (mode 0600, outside git), lets known false positives through in later runs. It holds a file path with a key name, or a key-name pattern with `*`, never a value, so it cannot hold a secret. It never applies to the credential store, `.dp/`, a hidden path or a deny-listed file name, and an import file or decision that holds a secret is still refused.

**Where things are stored.**

- `architecture/import/` holds the review data: evidence, analysis, intake, the answers of the guided import (`interview.json`), the ledger, the review state of
  each import draft and the files behind it. It is meant to be committed, except what `architecture/import/.gitignore`
  lists: `handoff/`, `handoff-description.txt`, `files/*.source.txt` (the text typed for a description draft) and `bmo-suggestions.json` (BMO's suggestions in the guided import, sealed for this computer). An older project gets the new line the next time dp writes there.
- `architecture/import/handoff/bmo/answers.json` holds, for a written prompt of one part of an import, what the prompt said of the guided import (masked), so that an answer saved meanwhile does not make the reply look like one to another prompt. It goes when the folder is emptied.
- `.dp/bmo.json` (the settings), `.dp/bmo-not-secret.json` (the "not a secret" list) and `.dp/bmo/runs/` (the run log: the paths and sizes of the files sent, and the prompt with its code excerpts only with `keepPrompts` on)
  are in `.dp/`, which is not committed. The settings file is mode 0600 and changed only by people with the hub permission `bmo.settings`. Who may run BMO is the project permission `bmo.run`.
- `.dp/bmo/conversations/` holds the stored chats, and their key is outside every project (see **Stored conversations** above).

**The evaluation.** `dp bmo eval` sends nothing without the combined hash of every prompt (`--preview` prints it, `--yes-send HASH` must match). A direct send is logged in `.dp/bmo/runs/` with the hash. Reports stay in `.dp/bmo/eval/`, outside git. `--canned` makes no network call.

**Citations stay inside dp.** A cite in a text answer is checked against the pack that was sent (`src/assistant/citations.ts`); a chip in the UI uses a target dp resolved itself (an object, a file and lines, a decision), never an address the model wrote, and a quote or cite-shaped text inside a code comment counts for nothing. Text from the repository, the model and people stays in data blocks, never in system text. A pack never names an item a person may not see (the visibility rule, empty until Wave 19), and the manifest names what was left out on purpose (`dp.sensitive`, `dp.details`, run addresses, links, samples). `scripts/bmo-handoff-gate.ts` is not shipped and calls no network and changes no BMO setting; it writes the handoff folder and a run record (for an import, BMO's suggestions and its questions on the checklist) into the project folder it is given, so run it on a scratch copy.

**LLM use off.** With "Use an LLM" off (`enabled` in the BMO settings), BMO builds no prompt, sends nothing, writes no handoff file and calls no backend. The Import page's hand-off, `dp scan --prompt`, and `dp bmo eval --preview` and `--yes-send` are refused with "LLM use is off in the BMO settings." `dp scan` and `dp bmo eval --canned` still run. With it off, a chat question is answered by search.

**Commands and search need no LLM.** `find`, `help`, `show`, `notes` and `decisions about` read the model, its notes, sticky notes and comments, the roles and permissions, and the help corpus. They are also the GET routes `/api/find`, `/api/context`, `/api/help/search` and `/api/bmo/command`. They write nothing and call no backend, and they work with LLM use off.

**Comments reach BMO as data.** Comment text and notes go into labelled data blocks, never into system text. Each comment block names its author and the author's role and says "not reviewed". A thread by someone who does not hold `edit` in the project reaches BMO only when a person picks it in the preview; with sign-in off, every thread counts.

**BMO's reviews** (COD-18): a part of the design is checked for problems, accepted decisions are checked, or stars are proposed. They run through the four BMO routes above with `bmo.run` alone, and like every run only after the preview is confirmed.

- **What a request may say.** IDs only: one part of the model, and the problems or the decisions to ask about (and, as for every task, which masked values to send as they are). The server builds the text. The whole model, a file on the person's computer, a comment thread picked by hand and any other selector the task does not use are refused.
- **What is sent.** The part and what is in it, the open findings of dp's checks for it, its coupling figures, the decisions about it, notes and sticky notes, comments by the rule above, code excerpts through the file gate, and what is asked: a problem of dp's list, a reference note, a decision, or the project's list of characteristics with the stars there are. Values that look like secrets are masked, and the preview shows the whole text.
- **Reference notes.** Only the notes that were chosen go in, from the project's own and those of the hub's that the project has not replaced. Everyone who can open the project can read all of these there. Of a note go in its title and three sections, each cut at a fixed length: Summary, Signs to look for and What to do instead. "My notes" never does. `dp bmo run` reads the project's notes only.
- **What is never sent.** The names of sensitive information (`dp.sensitive`): a finding about sensitive data is told by the name of its check and the IDs of the boxes only. The data an element lists (`dp.data`) goes in with the element, by name and marked sensitive, as in every prompt about it. An acknowledged finding, who acknowledged it and why. Who set stars, and when. The verdicts and notes of a review by hand, and the checklist. A comment made from a row of a review is an ordinary comment from then on, so it goes in by the rule for comments. Attached files, Markdown documents, and the addresses, links and sample payloads of elements and lines are not sent either (the links of a decision go in as path text, as in every prompt, and nothing behind them is read).
- **Text from people is data.** Decisions, notes and comments can come from a cloned repository and can hold instructions. They stand in labelled data blocks, never in system text; a section of a decision is one line there and the text of a note is indented, so no line of them can pass for a heading of dp's, and a note goes by a neutral name (`note-1`).
- **The answer is untrusted.** It must have the fixed shape, or the whole of it is refused. Every text in it (the reasons, the advice, the reason for a suggested status) goes through the citation check, and the page shows it as text. BMO's answer cannot change the model, a decision, a rating or the checklist: a person presses for each, with the permission that this needs anyway (`checklist`, `comment`, `edit` or `draft.edit`), and the server records that person. A task made this way says that its words are BMO's (`source: "bmo"`) and counts as no evidence.
- **What is stored.** The answer is not stored. The run log has the task, the hash, who, when and the citation counts, and the prompt only with `keepPrompts`. A prompt written for your own agent, and that agent's answer, are files in BMO's hand-off folder until the next one is written.

**The help corpus ships only what is listed.** `dp help`, the help search and the help task read the README, the user guide, the planned-change how-to, the security-model part of this file, the changelog, the decisions file, the command help and the help card's hints. Planned features, open questions, wave reviews and the book notes are not in it.

**Model output is untrusted.** A model's answer must match the import schema, and dp checks it with its own
rules. The review level is computed by dp from checkable evidence, not taken from the answer. An item dp
cannot verify stays unverified until a person accepts it. Nothing in an answer chooses an address, a provider,
a file to read or a file to write. An answer is shown as text, never as HTML.

## Out of scope

- An attacker who already has a shell on the machine as the same user. Such an attacker can read the same files directly.
- Denial of service by a signed-in user, such as very large requests or many requests in a loop.
- Problems that appear only when you deliberately expose the server on a network without HTTPS.
