# Wave 21 review: Static HTML export

|               |                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Wave**      | 21, Static HTML export, in two parts: 21a (the folder) and 21b (one file, attached files, CI examples); PRO-18         |
| **Release**   | 21a: 0.7.0. 21b: 0.14.0 (with Waves 37, 29 and 36)                                                                     |
| **Branches**  | 21a: `feat/w21a-static-export`. 21b: `feat/w21b-single-file-export`, in a worktree of its own                          |
| **Merges**    | 21a: PR #19, merge commit `126fd61b`, December 18, 2026. 21b: not merged yet                                           |
| **Size**      | planned M (21a) and S–M (21b); 21b built as M: about 1,000 lines added in `src/` and `ui/src/`, and 1,650 in `tests/`   |
| **Real runs** | none: the export sends nothing to BMO and holds none of its runs or conversations                                      |

## What was built

A model can go to somebody who has no dp: as a folder for a web host, or as one file for an e-mail. The reader sees the same page as in the app and can change nothing. Before anything is written, dp says what the copy would hold.

### 21a: the export as a folder

`src/export/` (`exportHtml.ts`, `materialise.ts`, `snapshot.ts`, `exportReport.ts`, `options.ts`), `ui/vite.export.config.ts` and `ui/src/exportMode.ts` (PRO-18).

1. **`dp export html [PATH] --out DIR`** writes a read-only snapshot of one project: the model on disk, or a git commit with `--model ref:<git ref>`, never a draft. It opens from a web host or from disk.
2. **A report first.** Without `--yes` dp writes nothing and prints what the export would hold: counts, what commonly should not leave the team, what was left out, the files, their size and a hash.
3. **What it refuses:** a value that looks like a secret, until the person names that field, and a project where a role has a "Cannot see" list, until the export is made for one role with `--as ROLE` (the filter behind it is of Wave 19).
4. **How the answers are made.** The chosen version is copied into a temporary project, the `--without` choices are applied to that copy, and the real app answers every read in process. So an export follows the rules of the app, with no second code path. The same input gives the same bytes; the clock is never read.
5. **A second build of the page** (`static-export/`), committed and shipped like `static/`, with classic scripts and relative paths.
6. **The page asks for nothing outside its folder.** A change is refused without a request, and a bar that cannot be closed says that this is a snapshot.
7. **The demo** got placeholders in place of values that look like tokens, and BMO's masking treats a database column type such as `VARCHAR2(128)` as a type name.

Later waves added their data to it, with tests, and with a row in the report for what commonly should not leave the team. What is in an export today is in the [user guide](../user-guide.md#static-export).

### 21b: one file

`src/export/singleFile.ts`, `limits.ts` and `exportHtml.ts`; on the page `ui/src/exportMode.ts` and `ui/src/canvas/layout.ts` (PRO-18).

8. **`--single-file`** writes one `.html` file that holds the whole export, for an e-mail or a chat message. It is made from the files of the folder form, after every check ran on them, so both forms hold the same.
9. **The page runs only its own scripts.** Its policy names the SHA-256 of its three scripts and its style, and no address at all. Diagrams, reference notes and attached files are blocks of data that the page reads when somebody opens them. The layout engine is a block too, and runs when a diagram needs it.
10. **`--out` names the file.** An earlier export as one file is replaced, any other file is not. The `index.html` of a folder export is refused too, because its `data/` would stay beside it. `--out x.html` without `--single-file` is refused with a hint, unless a folder of that name is there.
11. **Sizes.** More than 100 MB is refused, with the advice to write a folder. From 20 MB on, the report says that many mail servers refuse such a file.
12. **The report gives the SHA-256 of the file,** the same as `shasum -a 256` prints.

### 21b: attached files

`src/export/materialise.ts`, `snapshot.ts`, `exportReport.ts`, and `storedFilesAt` and `storedBytesAt` in `src/core/git.ts`; on the page `ui/src/common/Attachments.tsx` and `ui/src/api.ts` (PRO-18, REC-07).

13. **`--with attachments`** puts the attached files into the export, in both forms: only those that something in the export refers to. With `--model ref:<git ref>` they come from that commit. A file that git keeps there in another form (Git LFS, line endings) is taken from the disk, if its bytes are still those that were attached.
14. **The report lists the files** (the first 50, those that could not be put in before the others) and says of each whether it is in the export. One that is missing, larger than 10 MB or no longer the file that was attached is named and left out, and the export goes on.
15. **Text files go through the secret check.** A hit refuses the export and names the file as `attachment:<12 letters of its hash>`, which `--allow-secret-looking` takes. A file that changes has to be allowed again. An allowed file excuses no hit anywhere else.
16. **What dp cannot see, it says:** it does not look inside images, PDF and Office files, and a photo can carry where and when it was taken. A text file that holds the path of the project, the code or the home folder is listed under "Local paths".
17. **For a role with a "Cannot see" list** the files of hidden parts are not in the export, and neither is their name, their hash or their size, in the page or in the report. A file on a comment stays, as every comment does (SEC-04).
18. **On the page** images and text files open in a dialog. PDF and Office files are downloads, and the button says so. A file that is not in the export reads "Not in this snapshot", as before.
19. **More than 200 MB of attached files** is refused, because an export is made in memory.

### 21b: publishing from a pipeline

20. **`demo/ci-examples/github-pages.yml` and `gitlab-pages.yml`** export the commit on each push to the default branch and publish it. Both say at the top who can read such a site and that they were never run, and beside the export what to change when a role has a "Cannot see" list.

### 21b: fixed in the app

21. **Attached files open in a read-only panel.** With `dp serve --read-only`, for a person who may not edit, and during System Testing, their buttons were disabled together with the fields of the panel.

### Docs

Decisions PRO-18, REC-07 and the table "Decided, not built"; the security model and the release steps in `docs/CONTRIBUTING.md`; the section [Static export](../user-guide.md#static-export) of the user guide; `docs/determinism.md`; planned features A47 (new: code, the import review and BMO's runs in an export) and A9; stop 19 of the demo tour; MT-DRAFT-814 to 825 in the [manual test plan](../manual-test-plan.md).

### Public surface

- **21a:** the command `dp export html` with its flags and exit codes, because the wave adds that command.
- **21b:** the flag `--single-file`. `--out <dir>` reads `--out <path>` in the help, because it can now name a file.
- **No route, permission or `dp.*` key** in either part.

**README:** the read-only copy is now one file that a person can put in an e-mail, with a link to how to publish it as a website. The lines about it were rewritten and not added, because the page is at its limit of 1,500 words. No picture changed.

## How it was checked

### 21a

- `npm run ci` passed on 2026-12-18 (1,649 unit and API tests, 335 browser tests, after the review fixes).
- **From disk:** a classic script, a script added while the page runs, elkjs, `localStorage` and the address hash work from a `file:` address in Chromium and WebKit, with the page's policy on.
- **Tests** by agents that did not write the code: `export-snapshot`, `export-report`, `export-cli` and `export-scale` in `tests/unit/`, and `tests/browser/export.spec.ts`. Each of the demo's 125 diagrams and flows opened from disk and drew.
- **`/code-review` (high)** found five important points and three small ones, all fixed. The important ones: `--without links` kept the main link of an element; a project at `/app` refused an export that holds `/apps/1`; backtracking was offered and always failed; an unquoted `VARCHAR2(128)` was still masked; and the new WebKit and Firefox test projects broke a set-up with Chromium only.
- **`/security-review`** had no finding at its bar. One below it was fixed (319c6bb): a committed file name with a line break could make an export of a commit read content that was never in that commit.
- **Speed,** measured on 2026-12-17: 2,010 elements, 4,005 lines and 211 diagrams gave 221 files and 15.6 MB in about 27 s. The demo took about 0.1 s.

### 21b

- **First a trial,** before anything was built: a page with this policy opened from disk in Chromium and WebKit, ran its scripts, started the layout engine on demand, showed an image and downloaded a file.
- **CI.** The full CI steps ran on this computer, on `ec90c554`: 12,270 unit, API and command-line tests and 1,358 browser tests. One test with a time limit failed next to the browser tests (`rules-hostile.test.ts`, 16.7 s of 15 s allowed). Alone it passed three times, in 4.3 s, and this wave does not touch what it tests. Everything else passed. Only documentation changed after that.
- **Tests.** 46 more than before the wave (16 unit, 18 API, 12 in the browser), 10,329 in all in `tests/TESTS.csv`, where a test that runs over a list is one row. `export-single-file.test.ts` is new; `export-attachments`, `export-cli`, `export-report`, `export-scale` and, in `tests/browser/`, `export.spec.ts` and `attachments.spec.ts` grew. The browser tests of the export run in Chromium and WebKit, and open every diagram and the attached files in both forms.
- **38 deliberate breaks** of the code were made to see whether a test fails. All were caught but one: the second look at whether a stored file is a link, just before it is copied (`copyStored`), which no test can reach without a race.
- **Without the new options,** the page of an export is byte for byte what it was before the wave, and so is its data, but for one sentence: the Findings page says in other words that attached files were not checked. The built script and style changed too.
- **Speed.** The project of 21a's measurement now gives a folder of 17.0 MB in 3 to 4 s; as one file it takes 10 to 15 ms more.
- **By hand,** on a scratch copy of the demo. Without `--yes` nothing is written. The one file has 4.3 MB, and its SHA-256 is that of `shasum -a 256`. With its files the export is refused and names the runbook, and goes through once that file is allowed. For a role that cannot see the Payments Service, the name, the hash and the content of the runbook are in no file and in no line of the report. `--model ref:HEAD` gave the same file twice.
- **The commands of the CI examples** ran in a shallow clone, with and without a role that has a "Cannot see" list. The jobs themselves did not run.

#### The reviews

1. **Before the build:** `architect-reviewer` read the design and found nothing against the layering. Its points went into the plan, among them that attached files must stay out of the path check and the secret check, because an image as text looks like a secret. The owner approved the plan.
2. **Security review** (`security-auditor`): nothing high or medium, seven low. Six are fixed: the permissions to publish stood on the whole workflow and not on its last job; the path of `--out` was printed without cleaning it for the terminal; the ID of a line could stand in front of a data block on the page; one note named on many parts was read again for each; the secret check gave up on very deep JSON; and a comment promised more of the 12 letters than they give. The seventh is older and is in the limits (19).
3. **Code review of the finished diff** (`code-reviewer`): nothing important. Five small points, all fixed.
4. **Accessibility** (`accessibility-tester`): three findings, fixed with tests. With scripts off, the sentence of the one-file page was below the window, so the page looked empty. "Not in this snapshot" was faded to a contrast of 1.8 to 1. A damaged picture said that it was left out, and now says that it cannot be read.
5. **`/code-review`, high:** one important finding, fixed with a test: an export of a commit left out intact files that git keeps in another form, and said that they were changed outside dp.
6. **`/security-review`** of the whole branch: no finding. One low note is in the limits (11).
7. **A look at the repairs** (`code-reviewer`): one mistake in a rare case and four small points, all fixed: a file on disk that is too large to be a stored file counted towards the 200 MB; that limit had no test for a commit; the user guide did not say what to do about files that are committed already; one sentence there had an exception it did not name; and a damaged picture in a note still said "missing".
8. **A check of this file and of the changed docs against the code:** 15 sentences were wrong or not exact, and are corrected.

## Differences from the wave file

### 21a

1. **`--model`, not `--version`,** because `--version` prints dp's own version. It takes the values of the header `X-DP-Model`, but no draft.
2. **`src/export/`, not `src/core/`:** the snapshot builds the server's app, and `src/core` never imports `src/server`.
3. **`--code-root` was added,** because the rules for `--out` need to know the code folder. The export never reads it.
4. **`--without costs`** keeps the cost bands and the currency, which are settings. **`--without links`** also removes the main link of elements and relationships.
5. **Code diagrams draw no boxes** in an export, because they are made from the code. The panel lists the mapped file names.
6. **"Stop and ask if" fired once:** the secret check found six values in the demo. The owner's answer is below.

### 21b

7. **`--with code`, `import-review` and `bmo-runs` stay refused.** The wave file lists them as options; the owner moved them to planned feature A47.
8. **An attached PDF is a download** in an export, where the app opens it in a new tab.
9. **The limits of 100 MB, 20 MB and 200 MB** are new: the wave file named none.
10. **The larger model did part of the work** (Opus, where the wave file planned Sonnet), because that code decides what leaves the computer.
11. **"Stop and ask if" fired once more,** in the design: with the files in, the secret check finds the made-up key in the demo's runbook. The owner's answer is below.

## Limits and not verified

### The export

1. **An exported page has no** search over code, History, backtracking and System Testing: they need a server or git.
2. **A hub is exported one project at a time.** The whole hub as one site is planned feature A9.
3. **WebKit refuses more than 100 changes of address in 10 seconds.** The browser test waits for that; a person who clicks through diagrams very fast in Safari could meet it.
4. **An export that is stopped with Ctrl+C** can leave its temporary folders (`dp-export-…`) in the computer's folder for temporary files and, when it is stopped while it writes, a hidden one beside `--out`.
5. **In a folder, a data file that loads but is damaged** is not read again until the page is loaded again.

### One file

6. **A mail program or chat can still refuse the file,** or show it without running its scripts. The page then says that it needs JavaScript.
7. **Whoever has the file can change it.** The SHA-256 of the report tells the two apart, if the reader gets it another way.

### Attached files

8. **A link in a note to a PDF** downloads it without saying so first: the page knows the type only once it has read the file. The Attachments section says "Download".
9. **The reason of a disabled file** is not reached with Tab. It is text on the page.
10. **A file that git changed on checkout** (line endings) or did not fetch (Git LFS) is named and left out, unless the export is of a commit that holds it as it was attached. The user guide says how to avoid it.

11. **The check for secrets misses some,** as it does for every text. In an attached JSON file it also misses a secret that is the name of a field and is written with escapes (`\u0073…`).

### Not tried

12. Firefox (it does not start on this computer), Safari itself (WebKit through Playwright was used), a phone, a real mail program, a screen reader.
13. The two CI examples on GitHub and GitLab, and the `.gitlab-ci.yml` steps for the export on GitLab.
14. An export as one file near 100 MB in a browser.

### Older, seen on the way, not changed

15. At some window widths the path above a diagram has no room at all (seen on `code-channel-router`).
16. Notes in a read-only element panel show their Markdown as typed.
17. At 640 by 400 pixels, which is 200% zoom of a small screen, there are no side panels, so the files of an element cannot be reached there.
18. In the dialog of a text file the label is on an element where a screen reader may not read it, and some short notices may not be read out.
19. **The main link of an element can have any scheme** (`file:` too; `javascript:` is blocked). Elsewhere dp lets only web links be opened.

15, 17 and 18 belong to the accessibility audit of [Wave 28](wave-28-quality-for-1-0.md).

## Notes for the release entry

21a is in the entry of 0.7.0. For 0.14.0:

- **Added:** `dp export html --single-file` writes the export as one `.html` file, for an e-mail or a chat message. It opens from disk and loads nothing.
- **Added:** `--with attachments` puts the attached files into an export. Text files go through the check for secrets, and the report says which files are in it.
- **Added:** examples for publishing an export to GitHub Pages and GitLab Pages (`demo/ci-examples/`). They were not run on either.
- **Fixed:** attached files can be opened in a read-only panel: with `--read-only`, without the permission to edit, and during System Testing.
- **Changed:** `--out` with a name that ends in `.html` is refused without `--single-file`, unless it is a folder that is there.

## Questions

**None is open.** The questions of this wave were asked and answered, below.

## Questions, options and answers

### 21a, answered by the owner on 2026-12-17

1. **Where may `--out` point?** **Answer:** a folder inside the project is fine (such as `./public`), but not `architecture/`, `.dp/`, the project or code folder itself, or a folder that holds one of them.
2. **What about `--with` names that are not built yet?** **Answer:** dp knows them and refuses them with "not available yet".
3. **Which date does the page show?** **Answer:** that of `--date`, else the day of the commit for `ref:`, else none.
4. **The secret check finds six values in the demo.** **Answer:** put placeholders in the demo; and where the rule went too far (`VARCHAR2(128)`), count column types as type names.
5. **Firefox does not start on the owner's computer.** **Answer:** the Firefox run of the export's test is left to CI on Linux.

On 2026-12-19 the owner moved `--with attachments` from Wave 16 to 21b.

### 21b, answered by the owner on 2026-12-28

1. **The demo's runbook holds a made-up key, which the check of attached files finds.** The key is there on purpose: it shows what BMO's masking does. Recommended: keep it, so that the tour shows the refusal and how a person allows one file. The other choice: a placeholder, so that the demo exports with its files at once and the example of masking is lost. **Answer:** "Keep it".
2. **What becomes of `--with code`, `import-review` and `bmo-runs`?** No later wave builds them. Recommended: keep refusing them and list them as one planned feature, so that closing the wave does not lose them. Other choices: take the names away; or build them now, which makes the wave larger and moves Waves 29 and 36 back. **Answer:** "Keep refusing, list as planned" (A47).
3. **The plan with its limits** (100 MB for one file, a note from 20 MB, 200 MB of attached files, a PDF as a download). **Answer:** approved.

## Feedback

_(empty: for the owner)_
