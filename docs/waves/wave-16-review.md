# Wave 16 review: Images and files

|                   |                                                                                                                                                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 16, Images and files (16a: the attachment store, upload, references, UI, Markdown images, BMO and the export listing, REC-07; 16b: files on this computer opened in their default app, SEC-03, code files labelled original or planned, DRF-02, and BMO's one-file pick, COD-03) |
| **Release**       | 0.9.0 (with Waves 3, 4, 27, 32a, 34)                                                                                                                                                                                                                                                  |
| **Branch**        | 16a: `feat/w16a-attachments`, from `main` after Wave 3. 16b: `feat/w16b-local-and-code`, from `main` at `39d8c53` (after 16a)                                                                                                                                                          |
| **Merge**         | 16a: PR #40, merge commit `39d8c53`, December 19, 2026 (commits `8d6e738`, `7ed86d2`, `405c400`, `a4139c1`, `a049258`, `9378048`, `ebeb27c`, `12a72b2`, `7ad2528`, `1f7662d`, `cf59999`). 16b: PR #41, merge commit `7a74bea`, December 19, 2026 (commits `cda8ef1`, `4f2c1aa`, `4bb0815`, `e6e2dd8`, `e8687b1`, `5ec0084`, `99bbef2`, `7125c52`, `0c891f9`, `0b6ef8a`, `734bbef`, `88b76ab`, `d3a6a8e`, `c29854b`, `464c7ba`) |
| **Size**          | Planned M–L; built L, in two parts (owner's answer at the start of the run). 16b: 38 source files, about 2,600 lines added and 800 removed (the `App.tsx` count is mostly re-indentation), plus 13 new test files and the rebuilt `static/`                                            |
| **Real runs**     | BMO smoke runs on scratch copies of `dp init --demo` in each part: a handoff answered blind by a fresh agent, and Ollama `gemma3:1b` (see "How it was checked"). The opener was run for real once, by hand, on macOS                                                                  |

## What was built

### 16a: images and files (REC-07)

From the 16a pull request (#40) and the wave file's "Part 16a as built".

- **Store** (`src/core/attachments.ts`): files in `architecture/attachments/<sha256>.<ext>`, one per distinct content, beside the model and never copied into a draft.
  - The type comes from the bytes only: PNG, JPEG, GIF, WebP; PDF; docx, xlsx and pptx checked inside the zip (zip64, encrypted and macro-enabled files refused); UTF-8 text (.txt, .md, .csv, .json share the stored type `text`, kept as `<hash>.txt`).
  - Refused: SVG, web pages, scripts, programs, archives, old and macro-enabled Office files.
  - Limits: 10 MB per file, 500 MB per project (a warning from 80%), 20 uploads a minute (per session; per server with sign-in off).
- **Upload and serving** (`src/server/routes/attachments.ts`, `src/server/requestProtection.ts`):
  - `POST /api/attachments` takes the raw file as its body, with its own cross-site rule: `Content-Type: application/octet-stream` and `X-DP-Upload: 1` (a preflight that dp never answers with CORS headers), and the Host, Sec-Fetch-Site and Origin checks as on every POST. Only this route skips the 5 MB limit and the JSON-only rule.
  - Files are served with `nosniff` and `Content-Security-Policy: sandbox; default-src 'none'`. A route's own policy is put back after the app's security headers (`ownCsp`).
  - The hub passes request bodies on as bytes (an upload as a stream). Before, it decoded every body as text, which would have damaged binary files.
- **References**, through drafts, undo, the change list, `dp diff` and the three-way merge (`src/core/attachmentRefs.ts`, `src/core/modelEdits.ts`, `src/core/decisions.ts`, `src/core/comments.ts`):
  - `dp.attachments` on elements, relationships and diagrams, changed only through `POST /api/elements/:id/attachments`, `/api/relationships/:id/attachments` and `/api/diagrams/:key/attachments` (`edit`; adding a stored file also needs `attach`);
  - a decision's `## Attachments` section (byte-stable lines; a section that does not parse stays as text);
  - files on comments and replies;
  - `![alt](attachment:<hash>)` and `[name](attachment:<hash>)` in notes, sticky notes, decisions and reference notes; no other image source ever loads.
  - A file is in use when main, an open draft or its base, an undo step, a comment, a decision, a note, a sticky note or a reference note refers to it; it is unused only when nothing refers to it and it was stored more than a day ago (`UNUSED_GRACE_MS`).
- **Permission** `attach` (`src/shared/permissions.ts`, `src/server/auth.ts`): in the Architect, Engineer and Viewer presets; an accepted role file gains nothing (owner's answer).
- **UI** (`ui/src/common/Attachments.tsx`, `ui/src/common/attachmentBlobs.ts`, and the comment composer, decision editor and page, element, relationship and diagram panels, note and sticky editors): an attach button and pasted images; thumbnails; images and text in a dialog (text as plain text); a PDF in a new tab from a blob URL, a download where the browser blocks the tab; Office files download; the project's file use with **Remove unused files**.
- **BMO** (`src/assistant/packAttachments.ts`): the `attached-files` block (the list, then the masked text of text files; image, PDF and Office contents never sent; files on the person's computer by name only); the cite kind `attachment`; PROMPT_VERSION 2.2.0, text templates `@5`.
- **`dp check`** (`src/core/cliReports.ts`): unused files, a store near its cap, references to files the store does not hold, and an info line when no accepted role holds `attach`.
- **Static export**: attachments listed by name and path only; `--with attachments` stays refused (moved to Wave 21b, owner's answer).
- **Demo**: a sketch on the demo comment thread and `payments-runbook.md` (with a made-up token that is masked) on the Payments Service; an eval case `ask/payments-runbook`.

### 16b: opening a file on this computer (SEC-03)

- **`POST /api/open-local`** (`open`; `src/server/routes/attachments.ts`) opens, in the computer's default app, a path that a reference in the version shown holds: a `{local}` attachment of an element, relationship, diagram, decision, comment thread or reply, or a decision's `local:` link (`localPathsInVersion`, `localPathsInThreads` in `src/core/attachmentRefs.ts`).
- **Where it works:** only when `dp serve` serves one project on a loopback address without `--allow-host` (`src/cli.ts`); a hub passes no opener (`src/server/hub.ts`), and neither do the static export and the tests. The request must come from this computer (a loopback socket address and Host, no proxy header; `fromThisMachine` in `src/server/openLocal.ts`) and carry `X-DP-Open: 1`. `isLoopback` now also accepts IPv4-mapped addresses (`src/core/hosts.ts`). The state's `can.openLocal` tells the page.
- **The rules** (`src/core/openTypes.ts`, `src/shared/openLists.ts`):
  - `~/` is expanded, the real path is found with links followed, and it must be a plain file;
  - the stored and the real names are checked against the never list, seven groups that cannot be changed: programs, installers, packages, libraries and plug-ins; scripts; shortcuts and settings files; web pages and markup; macro-enabled Office files, add-ins and query files; archives and disk images; certificates and keychains;
  - the real name must be built in (`pdf doc docx xls xlsx ppt pptx csv txt md rtf png jpg jpeg gif webp`) or an added type that counts here;
  - content checks: program bytes, and scripts and desktop shortcuts by their first bytes; on Linux a file with the execute bit, and a path with `$` or a backtick, are refused; on macOS the "Open with" and alias checks run through `/usr/bin/xattr` (`macInspect`);
  - the opener starts with an argument list and no shell (`/usr/bin/open`; Linux `xdg-open`), detached; a start that reports nothing within 5 seconds counts as started;
  - just before the start, dp checks again that the path still leads to the file it checked (`stillSameFile`: the same real path, device and inode).
- **UI** (`ui/src/common/LocalFiles.tsx`, `ui/src/common/Attachments.tsx`, `ui/src/pages/DecisionsPage.tsx`): **Open** beside **Copy path** for each file on this computer where `can.openLocal` is true, only **Copy path** elsewhere; a label that differs from the path shows the path beside it. **Reference a file on this computer** beside the attach button in the element, relationship and diagram panels, the comment composer and the decision editor stores the path text and a name; it needs only the right to change the thing. Notes and sticky notes take no local references.

### 16b: the added open types

- `.dp/open-types.json` per project (`{"added": [...]}`, up to 50 types, mode 0600, outside git). dp records the sha256 of the file it saved, per project real path, in `open-types-accepted.json` next to its key file (`keyDir()`, outside every project). The added types count only while the file matches that record on this machine, so a file that arrives by a pull, a copy or a commit never widens what opens (`openTypesState`, `acceptedAddedTypes`, `saveOpenTypes`).
- `GET /api/attachments/open-types` (`open`): the built-in, never and added types and whether they count. `PUT` (`people.manage`, and only from this computer where opening is possible) replaces the list and refuses a never-list type. A type is 1 to 16 lower-case letters and digits (`OPEN_TYPE_RE`, used by the page and the server).
- The Roles tab section **Files that open on this computer** (`ui/src/pages/OpenTypes.tsx`), shown only where opening is possible; it says why added types are ignored and offers Save for a list not saved here.

### 16b: code files (DRF-02)

- No route writes a code file on main: `PUT /api/code/file` on main answers 403 ("dp no longer changes code files on main: open a draft…"). The state's `writeCode` flag is gone (`src/server/routeContext.ts`, `src/server/auth.ts`, `src/export/snapshot.ts`); the `code` permission means planning edits in a draft (`src/shared/permissions.ts`). Applying a draft still writes its planned code edits.
- A draft's `GET /api/code/file` for a file with a planned edit also returns `original`, the code folder's file (`src/server/routes/code.ts`).
- The code viewer (`ui/src/panels/CodePickers.tsx`, `FileEditor`) labels what it shows: "Original (code folder), read-only" on main, "Original (code folder)" in a draft with no planned edit, "Planned change in draft X", "Planned deletion in draft X", "Earlier version from git, read-only". A file with a planned edit has the tabs Planned change, Original and Compare (side by side, no highlighting).
- **Open in your editor** (`POST /api/code/open-local`, `open`): the code folder's source or data file (`SOURCE_TEXT`) opens in the text editor (`open -t` on macOS; Linux has no such choice, so `xdg-open` opens it in the app for its type), inside the code root and with no hidden part; scripts stay in dp's viewer.

### 16b: BMO reads one picked file (COD-03)

- The `localFile` selector of explain, ask and challenge (`src/assistant/runTask.ts`, `readPickedFile` in `src/assistant/packAttachments.ts`, `src/server/routes/bmo.ts`) reads one text file that a `{local}` attachment of the scope names (not a decision's `local:` link), for one run.
- Only where dp runs on this computer and the request came from it, and with sign-in on only for a holder of the hub permission `bmo.settings` (the file is read with the rights of the account that runs dp).
- `.txt`, `.md`, `.csv` or `.json` (the stored and the real name), at most 256 KB, UTF-8 with no NUL, no hidden part in the path, no name dp never sends to BMO. Only a file the attached-files list holds can be picked (the first 100 files of the scope). It is read through one handle opened without following a link, which must be the file that was checked.
- The text is masked like a stored text file and goes right after the list, before the stored text files, so the preview's hash covers it; the prompt names the file, never its folders. It is read again for the run, and a change gives the stale refusal (409). Nothing remembers the pick; the chat drops it when the question or the diagram changes.
- UI (`ui/src/common/BmoLocalFile.tsx`, `BmoSheet.tsx`, `BmoChat.tsx`): "Use this file for one run", with the path beside a label that differs from it; once read, "Goes with the prompt: NAME, size, N values hidden", or "NAME was read but does not go with the prompt" with the reason; a refused pick offers "Do not use the picked file, and preview again".
- Text templates `@6` and help `@4` (the rule about attached files says a picked file is read); PROMPT_VERSION stays 2.2.0. `scripts/bmo-handoff-gate.ts` (not shipped) takes `--local-file`.

### Docs

- Decision entries edited: REC-07 (new in 16a), COD-11, SEC-04 (16a); SEC-03, DRF-02, COD-03, COD-11, REC-04, REC-07, SEC-04 (16b). History rows in `docs/decisions-history.md`.
- `docs/CONTRIBUTING.md` (the security model: the upload route, types, why SVG is refused, the headers, what BMO gets, opening a file on this computer and its limits, the never list, the pick, no editing of code on main), `.claude/CLAUDE.md` (code map), `README.md`, `docs/determinism.md` (rows), `docs/planned_features.md` (A34 larger and more kinds of files, A35 very large code files and highlighted compare, A36 local references in notes and sticky notes), `docs/product-vision.md`, `demo/README.md`.
- `docs/manual-test-plan.md`: MT-DRAFT-360 to 370 (16a) and 371 to 384 (16b).

### Public surface

`tests/fixtures/surface.json` changed on purpose (`npm run surface:update`) in each part. Why:

- **16a.** The permission `attach` (no longer reserved; in the three presets): the owner's answer C4. The routes `POST /api/attachments` (`attach`), `GET /api/attachments` and `GET /api/attachments/:hash` (`open`), `DELETE /api/attachments/:hash` and `POST /api/attachments/remove-unused` (`edit`, decided on main), and `POST /api/elements/:id/attachments`, `/api/relationships/:id/attachments`, `/api/diagrams/:key/attachments` (`edit`): items 3, 5, 6 and 8 of the wave file. The `dp.*` key `dp.attachments`: item 2.
- **16b.** `POST /api/open-local` (`open`): opening a referenced file in its default app, the owner's follow-up to Q3.5 (SEC-03, item 12). `GET /api/attachments/open-types` (`open`) and `PUT /api/attachments/open-types` (`people.manage`): the added open types, kept in `.dp/open-types.json` (owner's answer of 2026-12-19). `POST /api/code/open-local` (`open`): "Open in your editor" for code originals (item 14). The state flags (`can.writeCode` removed, `can.openLocal` added) and `PUT /api/code/file` refusing on main change no snapshot entry: the snapshot holds routes with their permissions, and that route's rule is unchanged.

## How it was checked

### 16a

- `npm run ci` passed: 2,416 unit, API and CLI tests, 400 browser tests passed and 1 skipped; regenerating the demo and the UI build changed nothing; the package check passed.
- `/code-review` (high): five findings, all fixed (`7ad2528`), with tests: the attacher's name cleaned the same way everywhere (a typed comment author could make an entry unreadable and its file look unused); a day of grace before a file is unused; Markdown images and file links as plain text in BMO's answers; sticky-note text typed during an upload kept; a comment `attachments` value dp cannot read kept as written and its hashes kept from removal.
- `/security-review` (an Opus agent over the branch diff, then a verifier per finding): no finding reached the reporting threshold. The upload's cross-site rule holds (stop condition 1); a PDF opens inline from a blob URL safely (stop condition 2). One Low item was fixed in `1f7662d`: a stored file could be attached and downloaded under a name that does not fit its type (a text file as `fix-build.bat`); now a name must fit the type on attach, and every download is saved under a name that fits the type the server sends (`src/shared/attachmentNames.ts`).
- BMO smoke runs on scratch demo copies: a handoff answered blind by a fresh agent, 3 of 3 statements cited (`[attachment: payments-runbook.md:…]`), template `ask@5`, the runbook's token in the prompt as `token: •••`; Ollama `gemma3:1b`, 5,517 tokens in and 285 out, 0 of 3 statements cited (held back as bad cites): the path works end to end, and the 1B model's answer quality is not judged.

### 16b

- `npm run ci` passed after the code review fixes, in 235 s: typecheck, lint, format, 2,479 unit, API and CLI tests (136 files), `tests/TESTS.csv` up to date, the UI build with no change to `static/` or `static-export/`, 426 browser tests (the export spec also in WebKit), the demo regenerated with no change, `dp check --strict` on a new demo (one info line for the demo decision's `local:` file), and the package contents and install check.
- `npm run ci` passed again on the final tree (after the security review fix and with the wave file removed), in 233 s: the same checks, with 425 browser tests passed and 1 skipped. The skipped one is the home-line test in `tests/browser/bmo-connect.spec.ts` (Wave 25a), which skips itself when the line is not shown at the moment it looks (`isVisible()` does not wait); it ran and passed in the run before, and it skipped in both of 16a's CI runs.
- `tests/TESTS.csv` went from 2,322 rows on main to 2,409.
- `npm run dp -- bmo eval --canned`: exit 0; every canned answer scored as its kind says (124 answers, 21 cases).
- `npm run surface:check`: matches after the deliberate update.
- New test files: `tests/unit/open-local.test.ts`, `open-local-links.test.ts`, `open-types.test.ts`, `code-open-local.test.ts`, `code-files-views.test.ts`, `local-refs.test.ts`, `bmo-local-pick.test.ts`, `bmo-local-pick-limits.test.ts`, with the stand-in opener `tests/unit/openerFixture.ts`; `tests/browser/open-local.spec.ts`, `open-local-ui.spec.ts`, `code-files-ui.spec.ts`, `open-types-and-pick.spec.ts` (the fixture option `opener: "stub"` records each call and starts nothing). Tests that saved code on main now check the refusal and plan the edit in a draft (`tests/unit/features.test.ts`, `security.test.ts`, `import-security.test.ts`, `tests/browser/features.spec.ts`); `roles.spec.ts` and `decisions.spec.ts` follow the new read-only wording and `bmo.spec.ts` the template `@6`. No test starts the system's opener.
- `/code-review` (high): eight findings. Seven were fixed in `88b76ab`, with tests:
  - a refused pick could not be dropped in the BMO sheet or the chat, and the chat kept a pick when the diagram changed;
  - a file past the first 100 listed could be offered, picked and read, then left out of the prompt;
  - the preview said the picked file went with the prompt when the pack had dropped it for the budget (the picked text now goes right after the list, and the preview says whether it went and why not);
  - the Roles tab's Save was disabled for a list not saved on this computer, the one case its note asks to save;
  - the page accepted open types the server refuses (it now uses the server's `OPEN_TYPE_RE`);
  - the decision editor showed Open for a reference not saved yet;
  - a check-then-use gap on the real path: the pick now reads through one handle opened with `O_NOFOLLOW` whose device and inode must match the checked file, and the open routes check `stillSameFile` just before the opener starts.
  
  The eighth asked for this review file to say why the public surface changed (above).
- Found while writing the tests: in the BMO chat opened with **Ask BMO** from an object's menu, the first key went before the object's `[Name]` and the rest after it, because the input appears only once BMO's status is read and the caret set before that waited for the first key. Fixed in `88b76ab` (`ui/src/common/BmoChat.tsx`); `tests/browser/open-types-and-pick.spec.ts` checks the typed text. It dates from before this wave.
- `/security-review` (an Opus agent over the code diff of `src/`, `scripts/` and `ui/src/`, reading the request protection, the intercept proxy, the route rules and the code-file reads around it): no finding reached the reporting threshold, so there was nothing for the verifier step. Stop condition 5, the open route: not found unsafe, so Open in the default app ships, not Copy path only. What it checked and found holding:
  - a web page in the person's browser cannot trigger an open or a BMO read: the Host, Sec-Fetch-Site and Origin checks, the JSON-only body, `X-DP-Open`, no CORS answer to a preflight, opens only on a click in dp's own page, no framing; an intercept point passes a foreign page's Origin on unchanged, so it is refused;
  - a remote client or a hub cannot reach the opener (`src/cli.ts`, `opener: null` in `src/server/hub.ts`, `fromThisMachine`), and the route rules and the first-match `authorize` hold for the new routes;
  - a planted reference cannot open something that runs code: the never list on both names, the allow list on the real name (`.PDF` opens as a PDF; a trailing dot or space, `%2e` or look-alike letters give a type that is not on the list), plain files only, program and script bytes, the execute bit and `$` or a backtick on Linux, control characters, the absolute real path as the only argument (a leading `-` cannot be an option), no shell, the macOS attribute check refusing when it cannot check, and the check again before the start;
  - BMO cannot be made to read `~/.ssh`, `.dp/` or dp's key folder: text types and no hidden part on both names, denied names, `O_NOFOLLOW` with the device and inode, only listed references of the scope;
  - a pulled or copied `.dp/open-types.json` widens nothing; the removal of `writeCode` is complete; a draft's `original` stays inside the code root (`safePath`); the `isLoopback` change accepts only `::1` and `::ffff:127.x.x.x`.
  
  Below the threshold: with sign-in off, another account on this computer can add a reference and have BMO read such a text file, seeing the masked text in the preview, as it can use every other route (now said in CONTRIBUTING and COD-03); the BMO pick list showed a reference's label without its path, so a reference could name another file (fixed in `d3a6a8e`: the path is shown beside a label that differs from it, as in the strip, with a browser test); a click trick on another page can cause no more than a deliberate click on Open.
- BMO smoke runs on scratch copies of `dp init --demo` after `7125c52`, with a local reference on the Payments Service to a 509-byte `payments-oncall.md` holding a made-up `token: sk-oncall-…` line, on a real `dp serve` (127.0.0.1, one project, `can.openLocal` true):
  - over HTTP, without `localFile` the file is listed as "a file on the person's computer, not read" and offered in `pickableLocalFiles`, and its text is not in the prompt; with `localFile` its text is in the prompt with `token: •••` (1 value hidden), no folder in the system or user text, and a different hash;
  - handoff (`scripts/bmo-handoff-gate.ts write|check ask --element payments-service --local-file …`), answered blind by a fresh Sonnet agent that read only `prompt.md`: "3 of 3 statements cited", template `ask@6`, cites `[attachment: payments-oncall.md:12]`, `[attachment: payments-oncall.md:13]` and `[model: payments-service]` all checked;
  - Ollama `gemma3:1b` over HTTP (preview, then run with the hash): about 5,433 tokens estimated, 5,854 in and 306 out, about 4 s; 0 of 4 statements cited, 4 held back. The path works end to end; the 1B model's answer quality is not judged;
  - the file changed after the preview: the run is refused with 409 (stale); a request with `X-Forwarded-For`: 403 (`PICK_NOT_HERE`).
- By hand on macOS, with the system's opener, on a scratch demo served by `npm run dp -- serve <scratch> --port 8799 --no-open`: `can.openLocal` was true; a referenced real PDF opened in Preview (`POST /api/open-local` answered `{"ok":true}`; Preview had the file open); a referenced `disguised.pdf` that is a link to a shell script was refused with "dp never opens .sh files: scripts are programs: the app that opens one may run it."; a request without `X-DP-Open` (403), with `X-Forwarded-For` (403), with a cross-site `Origin` (403) and for a path nothing references (422) were all refused. The click in the page was checked only with the stand-in opener (the browser tests).

## Differences from the wave file

- Two parts, 16a then 16b, each with its own branch, CI, code review, security review and pull request (owner's answer at the start of the run).
- The added open types are kept in `.dp/open-types.json` (owner's answer). dp also keeps a record outside every project of the file it saved, so a list that reaches `.dp/` some other way (a copy, a commit of `.dp/`) counts only after someone with `people.manage` saves it on this computer.
- `PUT /api/attachments/open-types` also needs a request from this computer where opening is possible, not only `people.manage`.
- A read-only server (`--read-only`) still opens files: opening changes nothing in the project.
- The BMO pick works only where dp runs on this computer and the request came from it, and with sign-in on it needs `bmo.settings`. It reads only `{local}` attachments of the scope, not a decision's `local:` link.
- The static export lists names and paths only; `--with attachments` moved to Wave 21b (owner's answer).
- "Open in your editor" opens source and data files only (`SOURCE_TEXT`); scripts such as `.py` stay in dp's viewer.
- The 16b docs were written by a Sonnet agent, not Haiku.
- No "Stop and ask" fired. The upload's cross-site rule holds, a PDF opens inline from a blob URL, and the open route was not found unsafe (see the security reviews).

## Limits and not verified

From 16a:

- If both sides of a merge add an attachment to the same object, it is a conflict, because `dp.attachments` is one unit.
- An older dp drops a comment's attachments when it saves that thread.
- Opening a PDF from a blob URL behaves differently between browsers; headless Chromium downloads it.
- With sign-in off, all uploads share one rate count for the server.
- Projects with an accepted role file need `attach` added by hand.
- Every text file downloads from its direct URL as `<hash>.txt`.
- `dp find` does not search attachments; the draft summary has no attached-files block; the home card's numbers refresh late after a change that touches only the store.
- A file uploaded and never saved into anything counts as unused only after a day.

From 16b:

- Any program or other account on this machine that can reach 127.0.0.1 can ask for an open, limited to referenced paths and allowed types (with sign-in on, `open` is enough). An ssh tunnel, or a reverse proxy on this machine that adds no proxy header, makes a request look local.
- Someone who can write the file's folder can still swap the file between dp's last check and the moment the opener reads the path; the check just before the start narrows that window but cannot close it, because the opener opens by path.
- The built-in list includes `.doc`, `.xls`, `.ppt` and `.rtf`, which can carry macros or embedded objects (Office asks before running macros by default), and `.csv` opens in the spreadsheet app.
- Where Linux's `xdg-open` detects no desktop it may choose the app by the content. A start that reports nothing within 5 seconds is taken as started.
- Not run on Linux (no Linux machine): the opener, the execute-bit and `$` checks, and "Open in your editor" there (MT-DRAFT-371, MT-DRAFT-381; a row in "Checks that wait" in `docs/open_questions.md`). The rules are unit-tested with a stand-in opener.
- With sign-in off, any program or other account on this machine that can reach 127.0.0.1 can have BMO read a referenced text file and see its masked text in the preview, as it can use every other route. A page that tricks a person into clicking can cause no more than a deliberate click on Open.
- With the handoff route the picked file's masked text is written into `architecture/import/handoff/bmo/` (git-ignored), and run logs in `.dp/bmo/runs/` may hold it.
- A path in git is useful only on the machine it names, and shows the user name unless written as `~/`.
- Compare shows the two versions side by side with no highlighting (planned: A35).
- The frozen help corpus (`demo/bmo-eval/help-corpus.json`) still quotes the earlier SEC-03 and DRF-02 text and names the wave file; it is refreshed on purpose only.
- Manual test rows: MT-DRAFT-360 to 384 in `docs/manual-test-plan.md`.

## Notes for the release entry

Added:

- Images and files on comments, replies, decisions, elements, relationships and diagrams, and `attachment:` images and links in notes, sticky notes, decisions and reference notes: up to 10 MB per file and 500 MB per project, the type checked from the bytes, and the `attach` permission.
- References to files on this computer, with **Open** in the default app where `dp serve` serves one project on this computer (macOS and Linux) and **Copy path** everywhere.
- Files that open on this computer: types added per project on the Roles tab, counted only on the computer where they were saved.
- The code viewer labels the original and the planned file, with Planned change, Original and Compare tabs and **Open in your editor**.
- BMO lists attached files and reads text files after masking; it can read one picked text file on this computer for one run.
- `dp check` reports unused files, a store near its cap, missing files, and when no role holds `attach`.
- The static export lists attachments by name and path.

Changed:

- dp no longer changes code files on main: code edits are planned in a draft and written when it is applied.
- A hub passes request bodies on as bytes.

Fixed:

- In the BMO chat opened from an object's menu, typing right away put the first letter before the object's name.

## Questions

None open.

## Feedback

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### ★C4. Who may attach images and files?

**Analysis.** Attaching writes a file to the repository's disk. A text comment is a few kilobytes; an upload is up to a file cap.

**Options**

1. Whoever may comment may attach to a comment. Others attach where they may edit.
2. As option 1, but a person needs a separate permission.
3. Only people who edit, and only in drafts for those who edit in drafts.

**Recommended.** Option 2, with a per-project size cap.

**Owner's thinking:** Anyone can attach files, up to 10 MB per file, and files must be stored locally so dp can pull them up directly.

**Applied.** Option 1, expressed as the `attach` permission: it is in the default bundle wherever `comment` is, and a project can give it to any role; where someone may edit a thing, they attach to it. Files are stored in `architecture/attachments/` and opened through dp's own page (images in the page, PDFs in a tab, text in a dialog, Office files download). See C5.

### C5. Which file types, and how big?

**Recommended.** Images shown inline: PNG, JPEG, GIF, WebP. Download only: PDF, text, Markdown, CSV, JSON, Office files. SVG, HTML, scripts and archives refused. About 3.5 MB per file, because a file is sent as base64 inside the 5 MB request that also keeps other websites out. Do you need larger files, such as a 20 MB specification PDF? That needs a different upload route and its own security review.

**Owner's thinking:** (see C5; applied together)

**Applied.** 10 MB per file instead of 3.5 MB. That cannot go as base64 inside the 5 MB JSON limit, so [Wave 16](wave-16-review.md) now uses a raw upload route with its own limit and its own cross-site rule (a custom header that another website cannot send without a preflight, which dp refuses). Other limits: a per-project total (proposal 500 MB) and an upload rate limit, because people with `attach` write to disk.

### Owner answers (the wave file's section of that name, as written)

- **C4:** people with `attach` can attach (the permission is in the default bundle wherever `comment` is).
- **Q3.5:** also allow a reference to a file on the user's own machine, so nothing is duplicated (item 12). **Follow-up:** one click opens it in the system's default app, with the limits in item 12 (SEC-03): a label that differs from the path shows the path beside it; an allow-list of document and image types plus types added by `people.manage`; a built-in never list.
- **Open in the default app** is confirmed over "Copy path only"; Copy path only is the fallback on a server that is not on the reader's machine and, if the security review finds the route unsafe, everywhere (the stop condition below still applies).
- **Screen parity:** BMO can reach everything a person can see. For attachments that means they are listed, text files' content goes in redacted, and images, PDFs and Office files are listed only (item 10, COD-11), because dp cannot scan those files for secrets. A file outside dp is read only when the person picks that one file for one run.
- **Code files:** original and planned both open in dp, labelled, with a compare view and "Open in your editor" for originals; dp no longer edits real code files on main (item 14).
- **At the start of the run (2026-12-19):**
  - **Parts.** The wave runs in two parts, each its own branch, PR, code review and security review: **16a** builds the store, upload, references, the UI, Markdown images, BMO and the export listing; **16b** builds local-file references with "open in the default app" (item 12) and code files (item 14). Only 16b closes the wave.
  - **Added open types** (item 12) are kept in `.dp/open-types.json` on the reader's machine, outside git, so a repository from someone else can never widen what opens there.
  - **Static export** (item 11): names and paths only. `--with attachments` stays "not available yet" and moves to [Wave 21b](wave-21-static-export.md).
  - **Roles files already accepted** do not gain `attach` by themselves (the accept step of SEC-04 stays). The presets and projects without a role file get it at once; `dp check` and the People page say when no role of a project holds `attach`, and how to add it.
- **C5:** up to 10 MB per file. Files are stored locally in the project and open directly from it. This needed a raw upload route with its own cross-site rule (item 3); that design and the PDF-inline choice go to the security review.
