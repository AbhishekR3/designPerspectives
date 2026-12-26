# Wave 19 review: Lenses that hide data by project rules

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 19, Lenses that hide data by project rules: 19a (the server hides) and 19b (the page shows it, three lenses); changes to SEC-04, SEC-05, MOD-13 and 22 more entries, and the new SEC-08 |
| **Release**   | 0.12.0 (with Waves 9, 11, 18, 17)                                                                     |
| **Branches**  | `feat/w19-lenses-for-roles` and `feat/w19b-lenses-and-page`, each in a worktree of its own            |
| **Merges**    | 19a: PR #98, merge commit `f36b01e`, December 26, 2026. 19b: PR #99, merge commit `c007452`, December 26, 2026 |
| **Size**      | planned M–L with a split point; built in two parts, larger than planned (19a changes most routes)     |
| **Real runs** | BMO on scratch copies of the demo, as a role that cannot see everything: the hand-off, and the local Ollama model `gemma3:1b`, which was available |

## What was built

A role of a project can have a "Cannot see" list of tags. dp's server leaves the parts with such a tag out of everything it sends to a person with that role: diagrams, lists, totals, differences, older versions, downloads and BMO's prompts. The page says that something is left out, never what. Three more lenses are built in: DevOps, Security and Business.

### 19a: The server hides

`src/core/visibility.ts`, `visibleModel.ts`, `visibleEdit.ts` and `seenDrafts.ts`; `src/server/readFilters.ts`, `seenFiles.ts` and `routeContext.ts`; `src/assistant/sight.ts`; `src/export/asRole.ts`.

1. **The hidden set.** An entry of the list is `Group: Value`, or one word: a plain tag, or that value in any group. An element with such a tag is hidden, with everything inside it, its lines and the diagrams about it. An older version or a draft hides what its own tags hide and also what main hides now.
2. **A version without the hidden parts.** A route gets that version instead of the real one, so an answer is made from it and not cleaned afterwards. Each kind of data in the model is sorted into "shown" or "cleaned"; a new kind that nobody sorted does not compile, or a test fails.
3. **Findings, checklist rules, notices and "is it followed?"** are worked out on the real model and then filtered. On a model with holes they would say untrue things.
4. **Every route says how it filters** (`READ_FILTERS`). A route with no entry is refused to such a person, and a test fails.
5. **Edits** run once on what the person sees and are then merged into the real model. When a hidden part would change too, the whole edit is refused: "This contains parts you cannot see; ask someone who can." Undo, redo, drafts, apply and update from main follow the same rule.
6. **Areas that need the whole project are closed** to such a role: code import, the figures of the code scan, System Testing, traces, commit, push, people and roles, and BMO's settings.
7. **Code files** that only hidden parts name are not there, in the tree, the viewer, search, key code and BMO's excerpts. The same holds for stored files.
8. **BMO** gets the version of the person who asks, and each prompt is looked at once more for a hidden ID, name or path. An answer is not shown when what the person can see changed meanwhile. A stored chat turn from when they saw something else is not shown.
9. **`--as ROLE`** on `dp export html`, `dp export csv`, `dp context` and `dp bmo run`. It is needed as soon as a role of the project has a list.

### 19b: The page shows it, and three lenses

`ui/src/pages/CannotSee.tsx`, `ui/src/common/Visibility.tsx` and `visibilityText.ts`, `src/shared/hidingWords.ts`, `src/server/audience.ts`, and `lensesOf` in `src/core/designPerspectivesFile.ts`.

1. **The rows "Cannot see" on the Roles tab:** a list of tags for each role, with the tags of the model offered and "matches nothing now" beside an entry that no element has. The change is shown in words before it counts.
2. **What such a person sees:** a small mark on a box ("connects to parts you cannot see") and on a flow ("has steps you cannot see"), "visible parts only" beside totals, and one line in the menu under their name.
3. **The visibility symbol** (SEC-08) in three forms: Anyone, Only some, Only you. It stands on the panel of an element or a line, on comment threads, on the blocks of BMO's preview and on the Roles tab. Its tooltip names roles, never people.
4. **DevOps, Security and Business** are built in beside Engineer and Architect. A project's own lens with one of these names stays and is listed in place of the built-in one.
5. **The demo:** `demo/roles-example.json` and stop 34 of the tour, with two people at one project.

### Decisions and docs

SEC-08 is new. SEC-04, SEC-05, MOD-13, MOD-19, REC-01, REC-03, REC-04, REC-05, DRF-01, DRF-03, DRF-06, DRF-07, RUN-03, RUN-06, COD-02, COD-09, COD-12, COD-14, PRO-18, PRO-24 and HUB-03, among others, say what holds now, and `docs/decisions-history.md` has a line for each. The security model in `docs/CONTRIBUTING.md` has a new part, "What a role cannot see". The user guide has a part of the same name. The manual test plan has rows MT-DRAFT-682 to 701 (section 16a).

### Public surface

`tests/fixtures/surface.json` changed on purpose: the option `--as <role>` on `dp export csv`, `dp context` and `dp bmo run` (`dp export html` had it), and the field `sight` in a stored BMO turn. No route, permission or `dp.*` key is new. `workspace.json`, `designperspectives.json` and `architecture/roles.json` are as before; the list `cannotSee` has been in the role file since Wave 26. `tests/fixtures/compat/` is untouched.

**README:** the lenses say "five", one new sentence under "Show each person what they need" says that a group can be kept from seeing parts, and "A lens is not a lock" says what does leave parts out. Seven other sentences are shorter or gone, so that the page stays within its limit of 1,500 words. No picture changed: `overview`, `lens-operations` and `lens-finance` were taken again, and only the number on the bell differs, which depends on the day.

## How it was checked

Every step of `npm run ci` passed on the last commit of each part with a change of code: `7cee2fd5` for 19a (10,137 unit, API and CLI tests, and 1,095 in the browser) and `73bee7bb` for 19b (10,230 and 1,119). After the second one only this paragraph and the sentence on the screenshots changed.

- **Independent tests** (`visibility-leaks`, `visibility-equivalence`, `visibility-edits` and `visibility-attacks` in `tests/unit/`), by an agent that built none of it. 43 tests. One walks every route that reads (and those that only compute) as a person with a list, in main, in a draft, in an old commit and beside another version, and looks for the hidden words in each answer and header; the same walk as an architect finds each of those words, so it looks in the right places. One compares every answer with that of a project from which the hidden parts were really deleted. One makes random edits and checks that the hidden part stays byte for byte. When a guard is taken out of the code, they fail.
- **By hand, in a terminal:** stop 34 of the tour. The export for Partner leaves out 8 elements, 8 relationships and 1 decision. A search of the written folder for every hidden ID and name gave one hit in 128 files, "Event Stream" in a sentence that a person typed. The same search in the export for Architect gave 165.
- **By hand, BMO as Partner:** with `gemma3:1b`, "explain" for the API Application gave an answer with 4 of 4 cites that hold. The prompts for a diagram, the landscape and a review hold no hidden part, apart from words that people typed. By the hand-off, reading an answer from the folder is refused, a pasted one works, and a statement that cites the hidden Mobile App is held back.
- **By hand, in a browser:** stop 34 of the tour, by a script against a real `dp serve` on a copy of the demo, with two signed-in people, an architect and somebody with the role Partner. Rows MT-DRAFT-682 to 691, 695, 698 and 699 went as they say, with no error on the page, and none of the answers sent to the second person held a hidden name. The screenshots were looked at. Rows 692 to 694 and 696 are the terminal and BMO checks above. Row 697 (a hub) was not walked: tests cover it.

### The reviews

**Before the first line of code** (two agents, read only, Opus): a design check and a security check. Both said that the centre is right and found gaps, which went into the plan: findings must be worked out on the real model, an old commit must hide what main hides now, and an agent program in the repository could read every file.

**19a.**

1. **Two security audits** (Opus), one of the core and server, one of BMO, the export and the commands: 1 high, 3 medium and 7 low findings. The high one: a person could open the source of a hidden part by giving a visible box the folder above it as its code path. The medium ones: one request with a very long key could stop the server, a credentials restore could change where everybody's prompts go, and the agent program was refused only in the project that has the list. All of these are fixed. Two low ones are limits (4 and 6).
2. **Code review** (Opus): 5 important findings and 4 small ones, all fixed. The worst: the page of a person with a list saved positions without end on a diagram with a box that has no place yet. Also: a person could be locked out of their own draft, a tag that a list names could be renamed by applying a draft, an update could count a change of main as the draft's own, and each open draft made every reload slower.
3. **Speed.** With 8 open drafts on a large generated model, the state after an edit took 2.2 to 2.6 seconds for a person with a list. It takes 0.44 now, and 0.35 for a person without one.
4. **`/code-review`** (high): 4 findings, all fixed. Two were important: a design review offered rows about hidden things, and the preview of an apply did not say that a tag group in a list stops it.
5. **A last security pass** (Opus) over the fixes and the whole difference: 1 medium and 5 low findings. The medium one: a file that is gone from the store was told of with the number of the hidden decision, or the title of the hidden flow, that uses it. Five are fixed, and one is a limit (18). A second look at these fixes: 7 findings (one thing that worked before and did not any more, 4 small leaks, one part hidden that should show, one limit). Six are fixed; the limit is written down. A rare second way to be locked out of one's own draft, found by running the random tests with more seeds, is fixed too.
6. **Independent tests:** 3 findings. A flow or a sticky note that main hides could still be read in an old commit or a draft in which it was about something visible: fixed. An ordinary edit was refused in a file whose views have no numbers, as another program writes it: fixed. Two pages of the hub would not filter for an export made for a role: it cannot happen, because an export is made from a copy without the hidden parts and asks neither page.

Each fix has a test that fails without it, run against the code from before.

**19b.**

1. **Accessibility check** (Sonnet): 8 findings, all fixed. The names of the roles behind "Only some" could only be read with a mouse, and after a save on the Roles tab the focus was lost. No real screen reader was used.
2. **The two final reviews,** `/code-review` (high) and a security audit (Opus): 9 findings each, about 17 different ones, all fixed. A person with a list was shown nothing they must not see. The wrong answers went to the person who sees everything:
   - BMO's preview said "Anyone" over blocks that some roles do not get: a sticky note or a comment on a hidden diagram, the title of a draft with hidden parts, a figure that counts them. It looked for hidden names in the text. Now dp builds the same request once more for each role with a list and compares the texts.
   - The whole page failed for a person who sees everything while main, or a draft's copy of main, could not be read.
   - On the Roles tab, a role copied from another project could lose its list without a word, and Ctrl/Cmd+S said "Everything is saved" over a tag that was typed and not yet added.
3. **A second look** at those fixes (Opus): 2 findings and 3 small ones, all fixed. The preview could count what main hid earlier, when main was changed outside dp and an old commit was shown. The preview of a decision made from a draft always said "Only some". Each of the two has a test that fails without the fix.

## Differences from the wave file

1. **A line to a hidden element is gone.** The wave file kept it as a line to "hidden". The number of such lines would have told how many hidden parts there are (answer 1).
2. **A hidden step of a flow is left out** and the others are numbered again, instead of a "hidden step". It follows from answer 1.
3. **Areas that need the whole project are closed** and not filtered (answer 2). A role with a list also cannot manage people, whatever its definition says: with that permission a person could take their own list away.
4. **A decision about several parts** is hidden when any of them is (answer 3). The wave file hid only those that point at hidden parts alone.
5. **The target of a comment** reads "something that is not in what you can see", not "a hidden element". Hidden, deleted and only in a draft read alike, so the words tell nothing.
6. **The filter is not one function `visibleTo(rules, model)`** but a read-only version of the model that routes get in place of the real one.
7. **Commits and drafts that touch hidden parts** have a fixed text in place of their title. A draft gets a stand-in for its ID too, because dp makes the ID from the title.
8. **A tag group or value that a list names cannot be renamed or removed** by anybody until the role is changed. A rename would lift the rule without anyone having decided it.
9. **BMO's command backend is refused** to a person with a list, in a hub in every project, and a hand-off answer has to be pasted.
10. **BMO's settings are closed** to such a person in the whole hub, also with the hub permission `bmo.settings`: they decide where everybody's prompts go.
11. **The demo ships `demo/roles-example.json`** and no active rule. With one, the demo's export and its context packs would refuse on first use.
12. **The Security lens starts without colours** when the project has no characteristic Security. The wave file named the tags.
13. **"Stop and ask if":** the third one was asked before the build (answer 1), with the wording of totals (answer 4). The first did not fire: no read path was left without a filter. The fourth is item 12.

## Limits and not verified

**Not secrecy**

1. **Files.** Whoever has the repository, the project's folder or a shell on the computer reads everything, the lists and the drafts too. A list counts from the next request on and takes back nothing that somebody saw or copied before.
2. **Words.** dp leaves out parts, not words. A hidden name that somebody typed in a comment, a note, a description, a reference note or a visible line of code can be read, in exports too. So can one in a text that dp copied: a comment made from a row of a design review starts with the row's words, and a follow-up whose review was deleted keeps them.
3. **Only element tags hide.** A tag on a line hides nothing, and a single field cannot be hidden. A new element shows until somebody tags it.

**What a person with a list can still find out**

4. **That something is hidden:** a missing number in the decisions; "superseded" on a decision that a hidden one replaced; that the project's version changed after somebody edited a hidden part; the absence of a finding or a "Followed" that a hidden finding would change; the names of git branches; the tag group and the value that hide, in the sidebar.
5. **Something deleted from every version:** a decision about it still shows its ID.
6. **A lucky guess.** Who picks the ID, the name or the code folder of a hidden part for something new is told that this "contains parts you cannot see".
7. **An old BMO turn** comes back when what the person sees is again exactly what it was then.

**What such a person cannot do**

8. **Refused as a whole:** deleting something visible whose line is a step of a flow with hidden steps; undoing their own update of a draft when the hidden part of main changed since; applying an import draft that still holds something back.
9. **Drafts.** The stand-in ID of a draft with hidden parts holds until dp restarts; a page open on such a draft then shows main. While the code folder is gone, every draft with planned files counts as one with hidden parts. Two drafts can have the same title.
10. **Checklist.** What the code import asked is not shown to them. When two decisions have the same number and one is hidden, the other is not offered for a review.
11. **Files.** They can open a file they uploaded until dp restarts (the newest 500). One that they take away reads as gone, also when something hidden still has it.
12. **BMO.** The warnings about the design in "challenge" leave out checks of files. The line for the hand-off still tells the agent to write `result.json`, although the page asks for a paste.

**For everybody**

13. **After the upgrade** a project whose only manager's role has a list has nobody who manages it. `dp users` or `dp roles` repairs that.
14. **The first look after a start** is slow with many open drafts: 3.6 seconds with 8 of them on the large generated model.
15. **Auto-layout** by a person with a list can put boxes where hidden ones are.
16. **Deleting a hidden element** takes its tag away with it, so what was hidden only because of it shows again: its decisions, a sticky note that comes free, its code files. The question before a delete says so to a person who sees everything.
17. **An unknown field** in the model file whose value is the ID of a hidden part is left out as well.
18. **A new project made from a copy** starts with the starter roles, so the lists have to be set again there.
19. **The shared catalog.** With a role file that cannot be read it is closed to everybody who signed in. A person without access to the catalog's project gets it whole, as before.
20. **Older, seen on the way:** a person without any access to a project of a hub can still run the agent program, if one is set, in another project, and the program can read the files of both.
21. **Speed on a very large model** (5,000 elements, 630 of them hidden): a change by a person with a list takes 2.0 to 3.0 seconds, for others 0.8. On a model of 1,110 elements it is 0.3 and 0.1.

22. **BMO's preview takes longer** for a person who sees everything while roles have lists: dp plans the same request once more for each of those roles, to say truthfully what is "Anyone". With three such roles it took 0.4 seconds in place of 0.05 on a model of 1,110 elements, and up to 1.3 in place of 0.3 on the very large one.
23. **The preview of an import** says "Only some" on nearly every block while a role has a list, because such a role cannot ask for an import at all.
24. **In a hub, while the roles file of one project cannot be read,** nobody who signed in can change BMO's settings, because dp cannot tell who sees everything. `dp roles accept` on that project repairs it.

**Not tried:** a real screen reader, Firefox and Safari, forced colours, and the hub with several signed-in people by hand. MT-DRAFT-682 to 701 are the rows for a person.

## Notes for the release entry

- **Added:** a role can have a "Cannot see" list of tags. dp leaves the parts with such a tag out of everything it sends to people with that role: diagrams, lists, totals, older versions, drafts, downloads and BMO's prompts. It needs sign-in.
- **Added:** `--as ROLE` on `dp export csv`, `dp context` and `dp bmo run`, as on `dp export html`: the output holds what that role sees.
- **Added:** a small symbol says who can see a thing: Anyone, Only some, Only you.
- **Added:** the built-in lenses DevOps, Security and Business.
- **Changed:** a "Cannot see" list that was already saved counts from now on. Until this version dp stored it and hid nothing.
- **Changed:** while a role has such a list, `dp export html`, `dp export csv`, `dp context` and `dp bmo run` need `--as ROLE`, for everyone. A clone or a CI job runs `dp roles accept` first.
- **Changed:** a role with such a list no longer holds `commit`, `push`, `import`, `import.final`, `testing` and `people.manage`. A project whose only manager has one needs `dp users` or `dp roles` to get a manager back.
- **To say:** it is not secrecy. Whoever has the repository reads every file, and dp leaves out parts, not words.

## Questions

No question is open. Four were asked before the build, on December 25, 2026. The owner's answers as given:

1. **When a box the person can see has a line to a hidden element, what should they see?** Answer: "A mark on the box, no line (Recommended)": the line is gone, and the box carries one small mark, "connects to parts you cannot see", with no number, name or direction.
2. **Code import, the scan's figures, System Testing, traces, commit and push read the whole project. What should happen for a person whose role has a list?** Answer: "Close them for that person (Recommended)": they get the sentence "This needs someone who can see the whole project."
3. **Should a person see a decision that is about a hidden and a visible element?** Answer: "Hide it when any part is hidden (Recommended)": the text of such a decision almost always names all its parts.
4. **Should such a person be told that their view is not complete?** Answer: "Yes, once, and on totals (Recommended)": a short line in their user menu, and "visible parts only" on totals, whenever the role has a list.

The owner also approved these choices with the plan: a role with a list cannot manage people; old versions hide what main hides now; a tag that a list names cannot be renamed or removed; commits and drafts that touch hidden parts have a fixed text for a title; hidden steps are left out; the command backend is refused; the demo has no active rule.

The wave file has no section "Questions, options and answers". Its one open point, copied word for word:

> - **Open for the owner:** the lens settings are a starting point; changing one is a one-line change.

## Feedback

_(empty: for the owner)_
