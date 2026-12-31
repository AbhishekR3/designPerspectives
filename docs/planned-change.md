# Working with planned changes (model first, then code)

How to plan an architecture change, agree it, build it, check the code against the plan, and
land model and code together. Everything here runs locally; git is the only collaboration tool.

## The pieces

| Piece               | What it is                                                                                                                 | Where                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Draft**           | A copy of the model you edit without touching the main model. Holds the planned model and, optionally, planned code edits. | `architecture/drafts/<id>/` (`workspace.json`, `designperspectives.json`, `decisions/`, `base/`, `draft.json`, `code.json` + `code/`) |
| **Changes overlay** | Colours what a draft (or a git version) adds, changes and removes, down to code files and imports.                         | Dock → Changes; the strip above the canvas                                                                                            |
| **Coding plan**     | The work the draft implies, per system and container, with an automatic progress check where the code can show it.         | Strip → Coding plan…; `dp plan <draft>`                                                                                               |
| **Apply**           | Merges the draft into the main model (and, if you want, writes its planned code edits). Undo takes it all back.            | Strip → Apply…                                                                                                                        |
| **`dp diff`**       | What changed in the model and in mapped code since a git ref, as Markdown for a pull request.                              | CLI / CI                                                                                                                              |

## The workflow

### 1. Plan the change in a draft

1. Sidebar → **Drafts → + New draft**. Give it a title after the change ("Add audit log") and, if you
   like, a description. The draft remembers who started it (your git `user.name`) and the date; both
   show in the list. The **⋯** menu on a draft (or right-click) renames it, edits its description or
   discards it.
2. Edit the diagrams as usual: add, connect, change technology, remove. The strip shows `+added ~changed −removed`.
3. **Map new objects to code**: in the object panel, add the code paths the new component or container
   will live in (a file or a folder, even if it does not exist yet). Without code paths, the plan can
   only list the step; with them, it can check it.
4. Optional: **sketch code inside the draft**. Open a mapped file from a code diagram (double-click a
   file box) and edit it, or use **+ New planned file** in the code panel or in the object panel's
   Code section (for a new component with no code path yet: the file is planned and its path added to the
   object in one step). These edits are saved in the draft (`code/`), not in your code folder. They show as changed/added files on the code diagram.
   Use this for interfaces, skeletons or examples, not for whole features.

### 2. Agree it

- Commit the draft folder on a branch and open a pull request: reviewers see the draft's files, and
  can open the draft in the app (Drafts → the draft) to see the overlay.
- Or share the coding plan: strip → **Coding plan… → Copy Markdown**, or
  `dp plan <draft> --out PLAN.md`.

### 3. Build it

1. In the coding plan, set the **Branch** the code will be written on (e.g. `feature/audit-log`).
   It is saved in `draft.json`.
2. Write the code on that branch, by hand or with a coding agent; the plan's Markdown is a good brief.
   An agent that you [connected to dP](user-guide.md#connect-a-coding-agent) reads the plan by itself, checked against
   the code folder.

### 4. Check the code against the plan

- In the app: **Coding plan… → Check against: Branch …** (or the code folder, if the branch is checked out).
- On the command line: `dp plan <draft> --against feature/audit-log`, or `dp plan <draft> --check`
  for the working copy. Exit code 1 while steps are open, so it can run in CI.
- The branch is looked up in the repository of the code folder. When model and code are in two repositories
  (a hub project with its own history or code folder), check out both.

What is checked automatically:

| Step                        | Done when                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| Build a mapped object       | its code paths exist (a folder needs at least one source file)                                   |
| Remove a mapped object      | its code paths are gone                                                                          |
| Connect A → B (both mapped) | some file of A imports some file of B (found by pattern, see Limits)
| Disconnect A → B            | no such import is left                                                                           |
| Planned code edit           | the file exists / was changed / is gone (matching the planned content is reported, not required) |

Technology changes, protocols, flows and unmapped objects are listed **to check by hand**, and so is a
connection or removal where dP cannot tell whether an import exists (an import that several files match, or
a file it could not read in full). Model-only
changes (descriptions, tags, cost, ratings, owners) need no code work and are listed separately.

### 5. Land model and code together

1. When the plan is done, open the draft and **Apply…**.
   - If you wrote the code on the branch, **untick "Also write the planned code edits"**: only the
     model changes are applied. (Planned edits whose files you already changed would otherwise be
     reported as conflicts.)
   - If the draft's planned code edits are the code (small changes), leave it ticked: the files are
     written to the code folder. A file changed in the code folder since it was planned is a conflict
     and nothing is applied.
2. Commit `architecture/` with the code. Applying removes the draft folder, so the commit shows the
   draft disappearing and the model changing.
3. In the pull request, `dp diff --base origin/main` (see `demo/ci-examples/`) summarises the model
   and code changes for reviewers; `dp check` fails the build on model problems.

## Say what is going away

In a draft, what the draft adds is **Future**, what it deletes is **Removed**, and the rest is **Live**. You can
also tick **Deprecated** on a person, a software system, a container or a component that stays for now but is going
away ([user guide](user-guide.md#drafts-and-review)). The mark lives in the draft only. When you apply, dP lists
the marked elements and offers for each a checklist item or a proposed decision, "Retire" and its name, so that it
is not forgotten. The coding plan does not list the marks.

## Update a draft from main

Main can move while you work on a draft. **Update from main…** brings what changed in main into the draft, so
that you settle conflicts there, before you apply. Main itself is not changed. (The docs for developers also
call this a rebase.)

**When.** The button is on the strip above the canvas and in the draft's **⋯** menu when main changed objects.
When **Apply…** reports conflicts, **Update this draft first** opens it. It needs the right to change the
draft.

**How.** The dialog has one row for each object in conflict, with what main changed and what the draft
changed. Lines, child boxes, flow steps, notes and the like that hang on a removed object are on that object's
row. Pick one answer for each row:

| Choice        | What the draft gets                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------- |
| Main's        | the object as main has it (where one side removed it, the words say what happens to it)         |
| The draft's   | the object as the draft has it                                                                  |
| **Keep both** | the changes of both to one object, or both objects when each side added its own under one ID    |

**Keep both** is offered only where dP has nothing to guess: the two sides changed different fields, or added
to or took from the same list. For two different elements, relationships or decisions under one ID, the
draft's gets a new ID (a decision a new number); this is not offered on an import draft. If both changed the
same text or field in different ways, choose one side.

Under a choice, dP says what else comes back or goes with it, and it checks again after each choice. A choice
made before main or the draft changed is asked again. What goes without a question, such as the link of a
connector stage to an element that main removed, is listed under **Also** before you update. A rule that the
two changes break together, such as two containers with one name, has no choice: change the draft, then update
again.

**Update the draft** works once nothing is open. It is all or nothing, and one **Undo** in the draft takes it
back. Afterwards **main +N** is gone, and you can apply. Planned code edits are not changed.

## Undo an apply

**Undo** right after an apply brings back the model, the draft, the code files the apply wrote and the comment
threads it deleted. It takes away the checklist items and decisions that the apply made for Deprecated elements;
an item that somebody changed stays. A code file that was changed since is left as it is, and dP names it. **Redo** applies
again and leaves the threads; it is refused when you changed the draft after it came back. Of an import draft
applied in part, the accepted items come back into the review too; when that draft and main have changed the
same thing since, the draft stays as it is, and dP says so. Undo and redo of an apply need the right to apply
a draft.

Undo works as long as dP keeps running and no file of the model is changed outside dP (an editor, a `git pull`):
dP then reads the files again and starts a new undo history. dP keeps what an apply took away in
`.dp/trash/apply-<n>/` (not in git; the last 5 applies). When dP starts, and after an apply, it deletes those
older than 30 days. After a change outside dP the page says once, to who may apply drafts and sees the whole
project, that the apply cannot be undone any more and which folder holds the copy. From there, and after a
restart, you can bring it back by hand:

1. Stop dP. Open `.dp/trash/`; the highest number is the newest. Its `apply.json` names the draft, says when it
   was applied, lists the code files and says where each folder goes.
2. The draft: copy `draft/` to `architecture/drafts/<id>/`. The main model: copy the files of `main/` over
   those in `architecture/`, and delete the files in `architecture/decisions/` that are not in
   `main/decisions/`. This also takes away everything that changed in the model since the apply, by other people
   too: to have only the draft back, copy `draft/` alone.
3. Code files are in `code/` under numbers; `apply.json` says which file each one is, and which to delete.
   Deleted comments are in `threads/` (copy them to `architecture/comments/`).

An attached file that only the draft used can be missing if somebody removed the unused files since.

The files can hold secrets from your code: do not share them or add them to git.

## Import drafts

A draft made by `dp import` or by BMO from a codebase scan (see the [user guide](user-guide.md), "Bring in an existing
codebase") is an ordinary draft with a review next to it (`architecture/import/reviews/`). **Apply**
applies only the items a person accepted; the rest stay in the draft, which is rebased onto the new
main, and you can accept more and apply again. A draft whose review file is missing or unreadable is
not applied until you run "Check again", which makes every item pending. An import draft can also be updated
from main; its review goes on as it was.

## When your role cannot see everything

A role can have a "Cannot see" list ([user guide](user-guide.md#what-a-role-cannot-see)). With such a role you work on drafts as described
above, on the part of the model that you see:

- You see and compare the visible part of every draft. A draft that changes parts you cannot see is listed as "A draft with parts you
  cannot see". You cannot change its title, update, apply or discard it: ask someone who sees everything.
- Apply and **Update from main…** compare and merge what you see. The parts you cannot see stay as main has them. When a step would
  change one of them, dP refuses it whole: "This contains parts you cannot see; ask someone who can." The same is true for undo and redo.
- An import draft whose review still holds something back can only be applied by someone who can see the whole project.
- The coding plan has only steps about parts you see, and checks only files you may read.

A draft holds a full copy of the main model, whoever made it. So whoever reads the files in `architecture/drafts/` sees everything. And
nobody can apply a draft that renames or removes a tag that a role's list names: change the role first.

## Rules of thumb

- **One draft per change.** Drafts merge object by object; two drafts touching the same object
  conflict when the second is applied. Update the second from main and choose.
- **Keep the main model current.** The draft remembers the main model it started from (`base/`), so
  main can keep changing; only objects changed on both sides conflict. A muted **main +N** next to a
  draft (in the list and on the strip) says main changed N objects since the draft was started or last
  updated. Apply merges them and shows conflicts first; **Update from main…** brings them into the draft.
- **Map early.** Code paths on new objects are what turn plan steps from "check by hand" into checked.
- **Draft code is a sketch.** Real implementation belongs on the branch; the plan checks the branch.

## Limits

- The check sees files and imports only. Imports are found by pattern, with no parser (Python,
  JavaScript, TypeScript, Java, Kotlin, Scala, C#, Go, Rust, C, C++, Ruby and PHP; not Swift), so what a
  pattern cannot see is not found. Calls through HTTP, queues or dependency injection are not imports,
  so such connections are checked by hand.
- A draft's planned code edits are compared with the code folder as it is now, not as it was when the
  draft started.
- Undo of an apply works while dP keeps running, for the last 5 applies. It is also lost when main's files
  change outside dP (a `git pull`, a hand edit); the page says so and names the copy. The draft that comes
  back has no undo history of its own. When dP cannot make the copy, the apply still goes ahead and says that
  undo will not bring back the draft or the code files.
- A rule that two changes break together (two containers with one name) has no choice in **Update from
  main…**: change the draft.

### Other known limits of dP

Facts about what dP does today, not only about drafts. They are not tasks; some are covered by items in [planned_features.md](planned_features.md).

- Line routing is drawn by the app. Structurizr ignores the sidecar `layouts`, and connector stages are not model elements, so they do not appear in Structurizr views [Review, stage-a2].
- Imports are found by pattern in the languages listed under "Limits" above, with no parser. The scan, the code diagram, the coding plan and the import checks share that one reader [COD-06].
- dP supports macOS and Linux only. The packed tarball install was run for 0.4.0; the GitHub URL install and Structurizr's own tools were not (the owner's steps).
- Shared libraries and services are modelled as their own container or system (MOD-02); an element has one parent. The built UI (`static/`) is committed.
