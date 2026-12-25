# Wave 18 review: Drafts that keep up with main

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 18, Drafts that keep up with main: 18a (update a draft from main) and 18b (undo that restores the draft), changes to DRF-01, DRF-02, DRF-03, REC-01, REC-04 and SEC-04 |
| **Release**   | 0.12.0 (with Waves 9, 11, 17, 19)                                                                     |
| **Branch**    | `feat/w18-drafts-keep-up`, in its own worktree                                                        |
| **Merge**     | PR #92, merge commit `6cb3278`, December 25, 2026                                                     |
| **Size**      | planned M to L; built as L: about 5,500 lines added in `src/` and `ui/src/` (43 files), about 6,600 in the tests                                                                  |
| **Real runs** | No BMO run: no prompt changed                                                                         |

## What was built

When several people work in drafts, main moves while a draft is open. A draft can now take over what changed in main, with a person deciding each conflict, and undoing an apply brings back all that the apply took away.

### Update a draft from main (`src/core/rebase.ts`, `removals.ts`, `keepBoth.ts`)

1. **"Update from main…"** is on the strip above the canvas and in the draft's **⋯** menu once main changed an object. When **Apply…** finds conflicts, its dialog offers "Update this draft first".
2. **One row for each object in conflict** (`ui/src/drafts/MergeEditor.tsx`): what main changed, what the draft changed, and the choices. What hangs on a removed object (its parts, lines, flow steps, notes, its diagram) is on that object's row. Each choice says what else comes back or goes with it.
3. **The choices are main's, the draft's, and "Keep both"** where nothing has to be guessed: different fields, lists joined entry by entry, and two different objects that got the same ID. The draft's then gets a new ID, a decision a new number, and what names it follows: lines, diagrams, decisions, the rows of design reviews.
4. **dp checks again after each choice.** The result never depends on the order of the choices. A choice counts only on the state it was made on; when main or the draft changed since, it is asked again.
5. **An object that comes back is whole.** The steps of flows, stage links, tags and ratings that its removal took elsewhere come back with it. Where that side also changed the flow itself, the choice says what stays removed.
6. **What nobody is asked about is named** under "Also", such as a stage that loses its link to an element main removed.
7. **A rule that both changes break together** (two containers with one name) has no choice: the row says to change the draft.
8. **It is one undo step in the draft,** all or nothing. The draft's copy of main becomes the main of now, so "main +N" is gone. An import draft keeps its accepted and its open items.

### Undo of an apply (`src/core/applyStep.ts`, `applyCode.ts`, `recovery.ts`, `fileJournal.ts`)

1. **Undo brings back** the model, the draft, the code files the apply wrote and the comments it deleted. A code file that somebody changed since is left as it is, and named.
2. **A notice says what came back** and stays until it is dismissed, with the button "Open the draft".
3. **Redo applies again** and leaves the comments. It is refused when the draft was changed after it came back; places that a page gives to boxes by itself do not count.
4. **An import draft applied in part:** its accepted items are back in the review. When that draft and main have changed the same thing since, the draft stays as it is, and the notice says so.
5. **The copy** is in `.dp/trash/apply-<n>/`, outside git: the last 5 applies. When dp starts, and after an apply, it deletes those older than 30 days. Folders are 0700, files 0600. A link in the way is refused. `apply.json` in it tells a person how to bring everything back by hand after a restart.
6. **When no copy can be made** (no place, no right to write), the apply goes ahead, and the dialog says that undo will not bring back the draft or the code files.
7. **`Drafts.afterApply`** is the one list of steps that follow a successful apply, each given one `ApplyRecord`. Wave 17 adds its commit there.

### Elsewhere

1. **Three older faults were fixed on the way,** because this builds on them: main was not put back when its second file could not be written, a false undo step stayed when the history was full, and a file that another program wrote while dp read the model was not noticed, so dp's next edit wrote over it.
2. **An apply is now refused** when the text of a planned code file cannot be read, when `architecture/drafts` is a link, and when something else than a file is at the place of a planned code file.
3. **A decision file that dp cannot read** and that was repaired is written by an apply and an undo. Before, it was skipped without a word.

### Decisions and docs

DRF-01, DRF-02, DRF-03, REC-01, REC-04 and SEC-04 say what holds now, and `docs/decisions-history.md` has a line for each. `docs/planned-change.md` has two new parts, "Update a draft from main" and "Undo an apply", with the recovery by hand. The user guide, `docs/determinism.md` and the security model in `docs/CONTRIBUTING.md` are up to date. [Wave 17](wave-17-project-history.md) names the hook, and [Wave 19](wave-19-lenses-for-roles.md) says what it has to hide in the two new answers. The manual test plan has section 6a, rows MT-DRAFT-630 to 647. The demo tour has stop 32.

`docs/planned_features.md` had no entry for the update or the undo, so there was nothing to mark as built.

### Public surface

`tests/fixtures/surface.json` changed on purpose: two routes, `POST /api/drafts/:id/rebase-preview` (computes only) and `POST /api/drafts/:id/rebase`. Both need `draft.edit`, which covers a person's own drafts; `draft.edit.any` covers any draft. The preview is a POST because it takes the choices made so far, and it follows the draft right because only a person who may update the draft has a use for it.

No permission, command, flag, exit code or `dp.*` key is new. The files of the model and of a draft have the same format as before. `tests/fixtures/compat/` is untouched.

**README:** one sentence more under "Try a change before anyone builds it": if others change the same thing, you choose what stays. Some other sentences are shorter, so that the page stays within its limit of 1,500 words. No picture changed: the one of a draft was taken again and is the same.

## How it was checked

- **CI.** Every step passed on `ea6ffa1`: 8,678 unit, API and CLI tests, 1,059 browser tests, the demo, the package. After that commit only documents changed, and the search in one test file ("Random tests" below), which ran again with typecheck, lint and format. An older keyboard test in `editing.spec.ts` had failed once in an earlier full run, and fails now and then on `main` too: it pressed the next key before the box had lost the focus. It waits now, and passed 300 times.
- **Tests.** `tests/TESTS.csv` went from 7,256 rows to 7,520. New: nine unit test files (`drafts-rebase-core`, `-api`, `-cases` and `-random`, `drafts-undo-core`, `-cases` and `-random`, `undo-text` and `merge-editor-text`), two browser files (`merge-editor.spec.ts` and `apply-undo.spec.ts`), and two time budgets in `scale.test.ts`. Agents that did not build the feature wrote the `-cases` and `-random` files and most browser tests.
- **Random tests.** `drafts-rebase-random.test.ts` makes models, changes them on both sides, and makes choices: no reference to something that is not there, the same result in any order of choices, nothing lost without a word. 24,000 cases passed on the final code. `drafts-undo-random.test.ts` does the same for work with applies, undo and redo: 1,000 cases of 40 steps passed on the final code. A normal test run does a small part of these. In the last long run three updates looked as if no choice could close them. Two close with "Keep both", which the test had not tried, and one ends in a name that both sides gave, where dp says to change the draft. The test tries every combination now.
- **By hand:**
  - two accounts in a hub, on the running server: an engineer updates their own draft, is refused on the architect's, and can neither apply nor undo an apply. The architect applies the engineer's draft, undoes it (the draft is back and up to date) and redoes it. `.dp/trash/` had the modes above;
  - stop 32 of the tour, step by step as written, on a new demo folder: a conflict made in two steps, "Keep the draft's" and "Keep both", apply, Undo with the keyboard, "Open the draft".

### The reviews

1. **Code review of the update** (the `code-reviewer` agent, Opus): nine findings, all fixed. The worst: an object that came back had lost its flow steps, and two objects kept under new IDs left design reviews behind.
2. **Code review of the undo** (the same agent): nine findings, all fixed. The worst: an undo of a partial apply after more work on main could make the next apply remove things that nobody had removed.
3. **Security review** (the `security-auditor` agent, Opus): nothing critical, high or medium. Six low ones, all fixed: links inside a draft, a folder that a repository can bring to block new copies, the age limit while dp keeps running, and the time that very long lists take (22.6 s before, 0.08 s now).
4. **The random tests found four more faults,** all fixed: a box lost its place, a decision kept the name of something removed without a word, a redo of a partial apply left out a code file, and a row that nobody could close.
5. **Accessibility check** (the `accessibility-tester` agent): eight findings, all fixed, such as the focus that was lost after a choice, and a notice that covered the control with the focus. What stays is under "Limits".
6. **Speed** (the `performance-engineer` agent): with 100 containers, 1,000 components and 5,000 lines, a check with 500 rows takes 150 to 370 ms, an update about 350 ms, an undo 19 ms (260 ms with 500 code files). An apply takes 429 ms instead of 329, because it makes the copy. The undo history of a draft held 10 MB for each update; it is 6 MB now.
7. **Last code review** (`/code-review`, high), on the whole diff: three findings, all fixed, with tests:
   - a choice that was refused could be dropped without a word when another choice settled its row;
   - when another program wrote main's files during an update, the draft's copy of main could be newer than what was merged, and the next apply would have taken that work out of main;
   - looking at a code or connector diagram after an undo was enough for the redo to be refused.
8. **Last security review** (the `security-auditor` agent, in place of `/security-review`), on the whole diff: nothing critical, high or medium. One low finding was fixed before the merge: a crafted draft with one ID twice made the server work for ever. A second is fixed too: an apply that deletes 3,000 comment threads took 9.2 s and takes 0.5 s now.
9. **A last read of these fixes** (the `code-reviewer` agent, Opus): nothing important. One small case is limit 23.

## Differences from the wave file

1. **The words.** The UI says "Update from main…", not "rebase" (the owner's answer 2 below).
2. **"Keep both" goes further than tags and notes:** different fields of one object, and two objects with one ID (answer 1).
3. **Undo and redo of an apply need `draft.apply`** as well as `edit`, because they write code files and take a draft away or bring it back. The wave file did not say.
4. **Redo leaves the comments** that the undo brought back (answer 4).
5. **The copy of an apply goes** when an undo has brought everything back, and the age limit also counts after an apply, not only at a start.
6. **The optional part 18c** (planned code compared with the code at the draft's start) was not built, as the wave file allows.
7. **"Stop and ask if":** none fired. No field is ever blended. The copy can hold secrets from code files, so its folders are closed and outside git. The base of an import draft changes with an update, and its review goes on by the IDs of its items, which an update never changes.

## Limits and not verified

1. **Undo of an apply works while dp keeps running,** as every undo does. After a restart the copy serves a person by hand. It is also lost when main's files change outside dp, such as by a `git pull`.
2. **A draft that comes back** has no undo history of its own.
3. **Places and styles alone** never bring up "Update from main…": they are never in conflict, and an apply takes main's anyway. An update brings them in.
4. **Two texts of one field are never joined.** A person chooses one side.
5. **Comments stay with main's object** when both of two objects under one ID are kept.
6. **An apply can stop with "The view with key …"** when main placed the boxes of a system for the first time after the draft removed that system. This is older. Updating the draft first clears it.
7. **The same finding acknowledged on both sides** keeps main's reason. An update says so, an apply does not.
8. **When one side removed a tag group,** an element whose only other change is that tag can have a row that is not needed. Nothing is lost by it.
9. **A decision that main replaced** and whose older version a person takes from the draft can have "replaced by" out of step until the next change of a decision.
10. **The Undo button is on** for a person without `draft.apply`, and the server refuses with the reason.
11. **A failed apply** can leave an old single `comments.json` split into one file per comment. The comments are the same.
12. **A crash of the computer** in the middle of an apply or an undo was not tried. A process that stops at each write was, in the tests.
13. **Older, seen on the way:** decision records are written through `architecture/decisions` when that folder is itself a link.
14. **Not tried:** a screen reader, the dialog in Firefox and Safari (its browser tests run in Chromium), Linux by hand (CI runs there), and two people who update one draft at the same moment beyond what the tests do.
15. **A very large model** (ten times the one above) takes 14 to 17 s for the last check of an update, as its apply does. This is older. Up to 50 updates of one draft are kept for Undo, which can hold up to 300 MB for such a model.
16. **When two choices contradict each other,** the row says "Not decided", but the button of the last choice still shows as pressed. Another choice, or a change of the other row, goes on.
17. **From the accessibility check:** after Apply, and after Undo by its button, the focus is on the page, not on a control. The notice of an undo is many Tabs away from the Undo button, and cannot be reached while a dialog is open. The **⋯** menu of a draft moves by Tab, not by arrow keys (older).
18. **A repository that brings its own `.dp/trash/`** can push older copies of applies out. When `.dp/trash/` was added to git by hand, its `.gitignore` does not take it out again.
19. **Modes of files:** the copy keeps the mode of code files, not that of the model's files and the comments.
20. **Undo brings comments back** also for a person who may not comment: it takes back an apply, which that person may do.
21. **After the undo of an update,** an empty `decisions/` folder can stay in the draft.
22. **The preview of an apply** does not say that a pipe or a device stands at the place of a planned code file. The apply is refused then, with the name of the file.
23. **Redo after a moved box:** a box that the page placed after an undo and a person then moved normally stops the redo. When the draft's undo history is gone by then (another program wrote the draft's files, or more than 50 steps), the redo goes ahead. The next undo brings the box's place back.

## Notes for the release entry

- **Added:** a draft can be updated from main: **Update from main…** shows one row for each object that main and the draft both changed, and you take main's, the draft's or, where nothing has to be guessed, both. It is on the draft strip, in the draft's **⋯** menu, and in the Apply dialog when there are conflicts.
- **Changed:** undoing the apply of a draft brings back the draft, the code files that nobody changed since and the deleted comments, not only the model. dp keeps what an apply took away in `.dp/trash/` (not in git; the last 5 applies; those older than 30 days are deleted when dp starts and after an apply). Undo and redo of an apply need the permission `draft.apply` as well as `edit`.
- **Fixed:** main is put back when one of its files cannot be written. A file that another program writes while dp reads the model is noticed, and not written over. A decision file that dp could not read and that was repaired is written by an apply.
- **For people who upgrade:** nothing to do. `.dp/trash/` can hold old code files, so treat it like the code.

## Questions

No question is open. Four were asked before the build, on December 25, 2026. The owner's answers as given:

- **What should "Keep both" cover?** Answer: "Fields and same-ID objects (Recommended)": different fields and joined lists, and two different objects that got the same ID (the draft's gets a new ID).
- **What should the button be called?** Answer: "Update from main… (Recommended)", and in the Apply dialog "Update this draft first". The docs explain that this is a rebase.
- **Where should dp keep the copy for undo?** Answer: "On disk, as the wave file says": in `.dp/trash/`, the last 5 applies, at most 30 days.
- **What should happen to the comments that an apply deleted?** Answer: "Undo brings them back (Recommended)". Redo leaves them. REC-01 was edited.

The wave file had no section "Questions, options and answers".

## Feedback

_(empty: for the owner)_
