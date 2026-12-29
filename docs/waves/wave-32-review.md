# Wave 32 review: UI improvement

|               |                                                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Wave**      | 32, UI improvement, in two parts: 32a (the layout limits) and 32b (a polish pass and a light theme); MOD-14, CAN-05     |
| **Release**   | 32a: 0.9.0. 32b: 0.15.0 (with Waves 35, 38 and 28b), the first of its group                                             |
| **Branches**  | 32a: `feat/w32a-layout-limits`. 32b: `feat/w32b-ui-polish`, in a worktree of its own                                    |
| **Merges**    | 32a: PR #52, merge commit `2d6b10e`, December 20, 2026. 32b: PR #131, merge commit `38f3ead8`, December 29, 2026         |
| **Size**      | planned S–M (32a) and M (32b); 32b built as M–L, because the owner added the light theme: about 3,550 lines added in `src/` and `ui/src/`, 3,290 in `tests/` |
| **Real runs** | none: nothing here changes what BMO is sent or how its answers are read                                                 |

## What was built

dp grew wave by wave, and the same thing looked or read differently from page to page. After this wave there is one look, one set of words and one spacing for every page, in a dark and a light theme. The layout limits behind it have one home (32a).

### 32a: the layout limits in one file

1. **One file for the limits:** `ui/src/layoutLimits.ts` holds the screen-size limits (21 in 32a, 20 since 32b, where the Add list no longer opens by the width of the window), each with its label, meaning, unit and range, and the pure helpers that use them. `ui/src/hooks/useLayoutLimits.ts` is the store that `usePanels.ts` and `App.tsx` read.
2. **Window-size rules as attributes.** `installWindowClasses()` (`ui/src/common/windowClasses.ts`) sets `data-compact`, `data-narrow`, `data-tiny` and `data-short` on `<html>` before the first render, and the eight `@media` rules became rules behind `:where(:root[data-…])`, with the same specificity and order. The export's page allows no style of its own, so only attributes are written.
3. **Clamped panel defaults,** `clamp(min, share × window, max)`, shipped with min equal to max (250 and 320), so nothing changes until someone widens the range. A double-click on a drag handle forgets the stored width. A press that moves 2 px or less counts as a click and stores nothing.
4. **The tuning panel** for developers (`ui/src/dev/LayoutTuner.tsx`, only under `npm run dev`): a slider for each limit, applied live, with "Copy values". A unit test checks that neither shipped bundle holds it.
5. **Two repairs of the development server** (`ui/vite.config.ts`): every change was refused as cross-origin, and it answered other localhost ports.

### 32b: a light theme

`ui/src/common/theme.ts`, `AppSettings.tsx`, `ui/src/hooks/useTheme.ts`, `ui/src/colours.ts`, `ui/src/styles/tokens.css` (MOD-14, PRO-18, PRO-25).

6. **The theme follows the computer,** and **Theme: Computer / Light / Dark** in the new dialog **Settings** keeps another choice in this browser (`dp.theme`). Its button is at the foot of the sidebar of a project and of an export, and in the list of pages of a hub. The theme is set before the first drawing, follows the computer while the page is open, and follows a choice made in another tab.
7. **Every colour has a name.** No style file but `tokens.css` holds a colour of its own, and each token has a value for each theme. What code draws with (boxes, lines, overlays, the key, pictures) is one set per theme in `colours.ts`.
8. **What people chose stays as they stored it.** In the light theme a border, line, dot or text that would hardly be seen is drawn darker (`shownColour`). A fill set by hand is drawn as it is, and the texts and marks on it take a colour that can be read there, unless the text was set by hand too or the fill is no hex number.
9. **A downloaded picture** has the colours of the theme on screen. **An export** opens as its reader's computer is set, and has the same **Settings**.
10. **The dark theme is as it was,** but for some texts that are easier to read now (mark 02d) and the points under "Differences".

### 32b: the eight faults

Each has a test that failed before (CAN-05, CAN-11, DRF-01, MOD-20, COD-17).

11. **Typed text is no longer lost:** the form of a new decision asks before it is left, **Save** takes along an assumption that was typed and not added, and what a refused save of a table row or a name on the diagram held can be copied from the message.
12. **Escape** closes the Import page too, and takes the guided import and Talk it through one step back. It does nothing while a character is being composed (`ui/src/common/usePageEscape.ts`).
13. **Only what a person may do is offered:** "Build the draft" of the guided import, and Undo and Redo of an apply, say which permission is missing.
14. **A limit of a rule that dp refused** stays in sight; its preset is not folded over it.
15. **A flow opens beside its card,** not under it, when it is drawn larger that way (`fitInsets` in `ui/src/canvas/coveredEdges.ts`).

### 32b: hints beside a field

16. **An empty description, technology or label** says below it what to write there: the words of the open finding of "C4 basics" about it (`fieldHints` in `ui/src/common/findingsText.ts`, MOD-16). A rule that is off, an acknowledged finding and a person who cannot edit get no hint. It never stops a save.

### 32b: one set of words, one look

17. **Empty places** have one look and say what is not there and what to do next (`ui/src/common/Empty.tsx`, `emptyText.ts`). Where a filter leaves nothing, it says so: Data access called a filtered model empty before.
18. **The same words for the same thing:** "Try again", "Show on the diagram", "Copy the …". A refusal says *That needs the permission "…"*.
19. **One spacing scale:** the paddings, margins and gaps of panels, dialogs and pages come from tokens, mostly the steps of `--space-*`; `tests/unit/spacing.test.ts` holds that and names its five exceptions. The sizes of the boxes on a diagram are not touched, because the layout measures with them.
20. **What was left from 32a:** of the six rules that never applied, the widths of the Add list and of the name of a flow now go by the canvas, the padding of the list's entries goes by the height of the window, and the others are gone. The rules for 1100 px apply only below it. Rules and the guided import go by the width they have, as Decisions and Talk it through already did.
21. **Small faults of the walks:** with the server gone, dp says so in its own words; **Send** stays in sight below a long preview; the reason why an answer of an agent could not be read is scrolled into sight; a note on a box that a filter hides stays where it was; two drafts with one title show their ID under **Recent**; a reader of an export is not told to use a control that is not there.

22. **System Testing:** the setting for how long a call is held is in whole seconds, dp says "The body was passed through, so dp does not have it" where it said "No body", an empty folder of traces is said to be empty, and **Show trace** brings the trace of a call into sight (it showed nothing before).
23. **For the next person who signs in** in the same tab, the log of the bell is empty (CAN-11).

### 32b: the walk-through

The owner got a private page with pictures of 72 screens and dialogs and 31 numbered marks, each with a suggestion, and answered every one on 2026-12-29: 24 "yes" and 7 with words of their own (under "The owner's marks with words of their own"). **All 31 are done.** Two of them, marked "already", were part of the wave before the page was made.

| Mark | Screen | What was seen | What was done |
| --- | --- | --- | --- |
| 02a | A diagram | Decisions, Notes and Data access had nearly the same icon | Each has an icon of its own (`ui/src/common/icons.tsx`) |
| 02b | A diagram | It opened small, because the Add list and the bars take its room | It opens with the Add list and the details panel folded, at every window size. **Add** at the left and **Details** at the right open them, and the browser remembers that. A click on a box only selects it: a dot on the rail says so, and a screen reader hears the name. What is only in the panel, such as a comment, opens it for now (the note of CAN-05 lists what does) |
| 02c | A diagram | "Project files: 3.1 KB of 500.0 MB" stood alone, with big gaps after it | It is the last line of the section Attachments. Paragraphs in a panel have the normal gaps |
| 02d | A diagram | In the dark theme five pairs of text and ground were hard to read | The quiet text and the type line are lighter, the ground of a chip and of a button under the pointer is darker, the number on the red bell is dark, and the lines that sum up others and the text in an empty field are lighter. All reach the limits that the light theme has |
| 05a | Panel of a box | The four tag menus had four widths | One width, ending where the fields above end |
| 05b | Panel of a box | "(open)" stood on a line of its own | It is a part of the diagram's name |
| 05c | Panel of a box | Coupling was three loose lines | Rows with a label and a figure |
| 05d | Panel of a box | "from the system" and "Gap: met" lined up with nothing | In line with the stars |
| 06a | Panel of a line | "Open connector detail" was a filled button across the panel | An ordinary button |
| 07a | A flow | Output, Input and Files ran into each other | A line and the normal gap between them |
| 08a | A draft | Its title was cut, though the strip has two rows | The title and the buttons have the first row, the rest goes under them |
| 09a | Apply | Four lines about Undo stood before what is applied | A sentence or two on what becomes of the draft; the rest is behind **What Undo brings back** |
| 11a | Update from main | "After the update…" touched the box above it | The normal gap |
| 18a | Checklist | The menu of an item was a pale, empty pill | The same "⋯" button as in the list of drafts |
| 18b | Checklist | "Add the … list" read like text | Buttons, and **Clear done** too |
| 22a | BMO's chat | The field was narrow | It has the whole width; the buttons and the hint stand below it |
| 24a | A decision | The bin dropped to a row by itself | The buttons stay together |
| 26a | New decision | The round buttons sat over the text of their cards | Beside the title of each card |
| 28a | Data access | The button said "CSV" | **Download CSV** |
| 28b | Data access | Links in the text were underlined only there | As on the other pages: underlined under the pointer |
| 34a | Characteristics | The column Why was cut | Pointing at the stars shows a value in quarters, and only a click saves it (`ui/src/common/StarsPick.tsx`); the filled stars sweep to the new value. The number field and the column Gap are gone (a row's gap is in its **Details**), and Why can be read at 1440 px. With the keyboard: arrow keys, then Enter |
| 36a | Start a review | The name of a note ran into its description | The name on a line of its own, the description below it and set in; the same for decisions and rules |
| 42a | From a description | "0.0 KB of 60 KB" stuck to the button | The normal gap, and the room is said in words: "240 words. There is room for about 10,000." A text that is too long says how many words to take out |
| 45a | Dialogs | Whole sentences stood in small capitals | Headings of dialogs are in normal letters |
| 45b | A large project | The theme switch was at the end of the scrolled list | The theme is in a dialog **Settings**, not on the page itself. Its button is at the foot of the sidebar, which stays in place, and in the list of pages of a hub |
| 46a | Characteristics dialog | Nothing showed where one ends and the next begins | A line between them, and the × beside the name |
| 53a | Shared catalog | "Add to…" stood in the middle of the row | In the column **Used by** |
| 55a | Credentials | Loose sentences with large gaps | One short text and the normal gaps, in the BMO box below it too |
| 57a | People | The last column was cut at 1440 px, under a code word | A menu says only **Default** where the person has their own role, which the column **Role** (before: "Role everywhere") shows. The hub permissions have names: **Runs the hub**, **Credentials**, **BMO settings** |
| 61a, 70a | Empty pages | Each looked different; History showed a warning | Already: one look for all (item 17) |

### The plan of the revamp

24. **[Wave 38](wave-38-ui-revamp.md)** is the rest of the UI revamp, for 0.15.0 and before Wave 28b. It starts with a discussion.

### Decisions and plans

Edited: MOD-14 (its title too: "dark only" no longer holds), MOD-15, MOD-16, MOD-20, CAN-05, CAN-11, DRF-01 and PRO-25, each with a line in `docs/decisions-history.md`. The planned feature A23, the light theme, is built.

### Public surface

- **Nothing changed** in the routes, commands, flags, exit codes, permissions and `dp.*` keys (`npm run surface:check`), and nothing in a file format. `GET /api/state` has one more field, `stepNeedsApply`.
- **New in the browser:** `dp.theme`.

**README:** the picture of each section was taken again, because the toolbar, the side panels, the strip of a draft and the Characteristics page look different. A sentence under the first picture says that the app can be dark or light. The first step of the demo says where the details are, the text about characteristics no longer names the gap, and three sentences are shorter, so that the page stays within its limit of 1,500 words.

## How it was checked

### 32a

- **The look did not change:** the computed style and the box of every element were the same before and after, for 326 combinations of screen and window size (widths 700 to 1,920 px, heights 640 to 900 px), but for one colour level in a few pictures of the Decisions page, which also differed between two runs of the old code.
- **The whole CI passed** on `310861e`: 2,956 unit and API tests, 536 browser tests, 1 skipped.
- **Reviews:** the code review found a race in a new test and four small points, the review of the pull request six small points; all were fixed or written into the docs, but for the tuner's place in the stacking order, which stays on purpose. The security audit found two older points of the development server; one is fixed, `--host` is under Limits.

### 32b

**Tests.** New browser files: `theme`, `typed-text`, `page-escape`, `field-hints`, `empty-states`, `small-faults`, `panels-start` and `characteristics-panel` (`tests/browser/`); new unit files: `theme`, `spacing`, `empty-states`, `error-text` and `description-room` (`tests/unit/`), beside new cases in older files. The list holds 11,192 tests, 137 more than before: 7,266 unit tests (7,210 before), 2,166 API, 368 CLI and 1,392 browser tests (1,311 before). The new tests of the eight faults, of the small faults and of the last repairs were run against the page from before, where they fail. The browser tests open both side panels first and run in the dark theme; only `panels-start` and parts of `layout` and `agent-changes` start as a new person does, and only `theme` and a few cases see the light theme.

**The whole CI** on `a63d129f`: every step passed: 13,284 runs of unit, API and CLI tests (677 of them with a time budget), 1,518 runs of browser tests (the export in three engines), the demo made again without a change, the contents of the package, and an installation from it. No test was skipped. The commits after it change documents only.

**The dark theme.** Pictures of 72 screens before and after the theme were compared; what differed was looked at. The spacing was compared the same way.

**By hand in the built app,** on copies of the demo: the theme in a project, on the hub's pages and in an export as a folder and as one file; the pages at 1440, 1100 and 800 px; the chat in a low window; each of the eight faults.

### The reviews of 32b

- **Code review** (`/code-review high` on the six steps before the marks): 3 findings, all fixed. In the light theme the quieter texts on a dark box set by hand could not be read; Escape in Talk it through closed the page over an open list; the bar at the foot of the guided import could cover the row that has the focus.
- **A fresh look at those repairs** found one that was not complete: a pale fill written with three digits, and the orange that dp itself offers as a fill, were hard to read in the light theme. Fixed: every text on a fill reaches 4.5 to 1, which a test holds for all fills that dp offers and all greys.
- **Accessibility,** in both themes, by keyboard and by measuring 72 screens. Fixed: what has the keyboard was hidden behind the **Send** row of the chat; in the light theme the borders of fields, placeholders and some dots of the overlay dock were too weak; the cells of a free table and the list of steps had no name. The weak places of the dark theme became mark 02d.
- **Security audit:** nothing high or medium. Two low findings, both fixed: a viewer could read in `GET /api/state` that the last change on main was an apply, and what one person typed and could not save stayed in the bell for the next person who signed in to the same tab.
- **Two reviews of the marks,** one for the stars and the folded panels, one for the rest: nothing that had to stop the merge, 10 things that should be fixed and 17 small ones. Fixed, among others: the pointer decided what Enter sets on the stars, a trace and a note opened nothing while the panel was folded, texts on a box with the colour of an overlay were hard to read, the room of a description was wrong for long words, and messages stayed after signing out. Three small ones stay as they are: the line about the project's files is not shown where nothing is attached; below 760 px, where dp shows no side panels, what is only in the panel cannot be opened, as before; a second click within the moment that an undo takes is a click of its own.
- **The whole CI on the marks** found three browser tests that failed, and with them two real points: the button of an agent's changes had a row of its own in the strip of a draft, and "What Undo brings back" closed by itself while a draft was looked at again. Both are fixed; the third test expected older words.
- **A look at those repairs, and accessibility** (stars, Settings, the folded panel, People): 9 things that should be fixed and 10 small ones. Fixed, among others: a nudge of the mouse threw away what the keys had chosen, "What Undo brings back" promised code files that an import applied in part had not written, a screen reader did not hear what was selected while the panel is folded, and the focus was lost after a person was added.
- **A short last look** at the repairs before found two things that should be fixed: a trace that was picked closed a paused call and lost what was typed in it, and a line that sums up others had no name for a screen reader. It also found two older faults: **Show trace** in the panel of a call showed nothing, and the sentence about undo was untrue for an import applied in part. All are fixed.
- **The whole CI on that state** found one browser test that failed, and with it an older fault: a press on the question of **Take out** right after it appeared was ignored. It is fixed, with a test that fails on the page from before.
- **The look at these repairs** found three more, each fixed with a test that fails on the page from before: **Show trace** did nothing for the trace that was shown before, while dp still looked for a trace, up to 12 seconds, that was said out of sight, and the stars did not take the press of a pen that cannot hover or of a mouse that slipped off and came back.

## Differences from the wave file

### 32a

1. **`main.tsx` waits for the tuning panel** under `npm run dev`, so that a remembered value applies at the first drawing.
2. **The sidebar's default share is 0.195,** not 0.1953, so that the slider can come back to it.
3. **More in the tuner than planned:** "Move to the other side", warnings, and values that are read out with their unit.

### 32b

4. **A light theme.** The wave file had it under "Out of scope". The owner added it on 2026-12-29 (see the answers below).
5. **Behaviour changed in eight named places,** which the owner approved as "the eight clear faults", and in two that the owner asked for in the walk-through: the Add list and the details panel start folded (02b), and stars on the Characteristics page are set by pointing and clicking, without a number field or the column Gap (34a). Beside these, the small faults (items 21 to 23) and the repairs after the reviews changed what dp does in single places. The rest is look or words.
6. **The plan of the revamp became a wave of its own** (Wave 38) instead of more items here.
7. **What changed in the dark theme:** spacing moved by a few pixels to the scale; the name on a pale fill set by hand stays dark under an overlay; the quiet texts and the icon on a box that an overlay or a pipeline colours can be read; a colour written with three digits (`#abc`) is mixed as any other. The quiet text, the line with the type of a box, the ground of a chip and of a main button under the pointer, the number on the red bell, placeholders and the lines that sum up others have other values, because the owner marked them (02d).
8. **"Stop and ask if":** no case came up beyond what the owner had approved.

## Limits and not verified

1. **The quieter texts on a pale fill set by hand** are as before in the dark theme: the description and the type can be hard to read there. In the light theme they take a colour that can be read. Left for the audit of [Wave 28b](wave-28-quality-for-1-0.md).
2. **A fill set by hand is not changed** by the theme. A dark box on the light canvas stays a dark box.
3. **The theme is kept per browser,** not per person or project.
4. **Undo of an apply without `draft.apply`:** the button says why it is off; the entry in the right-click menu is only grey. The keys (Ctrl/Cmd+Z) still ask the server, which refuses with its own sentence.
5. **Contrast is held by a test on the pairs of colours,** not on every place of the screens. On 2026-12-29 the texts in sight on 71 screens were measured in both themes: each reaches 4.5 to 1, but for boxes that are dimmed on purpose (what a draft does not change, what is outside a step of a flow or a chosen overlay value, and the neighbours on a code diagram).
6. **Printing** follows the screen: dp has no print feature.
7. **Stars on the Characteristics page:** a quarter of a star is about 4 px wide, so a finger hits a whole star more easily than a quarter; the panel of an element still takes a number. A value that is only shown is drawn paler, below 3 to 1 for some colours; the number beside it can be read. A value chosen with the keys goes when the stars are left without Enter.
8. **32a:** a width of 250 px stored by a double-click before 32a stays a stored choice. `npm run dev -- --host` puts the development server's proxy on the network: do not use it while `dp serve` has no sign-in. `NODE_ENV=development npm run build` would ship the tuner, and a unit test then fails.

**Not tried:** Firefox (it does not start on this computer), Safari itself (WebKit through Playwright was used for the export), a real screen reader, real browser zoom, a computer that changes its theme by the time of day (the change itself was tried through the browser).

In the [manual test plan](../manual-test-plan.md) the rows MT-DRAFT-858, 859 and 860 are new. The rows MT-DRAFT-05, 10, 13, 28, 68, 216, 218, 228, 386, 394, 533, 558, 597 to 601, 610, 808 and 827, G-56 to G-58 and U18 changed.

## Notes for the release entry

32a was released in 0.9.0. For 0.15.0:

- **Added:** a light theme. dp follows the computer, and **Settings** at the foot of the sidebar keeps another choice in this browser. Exports have it too, and a downloaded picture has the colours on screen.
- **Added:** below an empty description, technology or label, the panel says what to write there.
- **Fixed:** the title of a new decision, an assumption not added yet, and what a refused save of a table row or a name on the diagram held were lost.
- **Fixed:** Escape did nothing on the Import page, and closed a page while a character was being composed.
- **Fixed:** "Build the draft" and the undo of an apply were offered to people whose role does not allow them.
- **Fixed:** a flow opened very small when its card stood above it.
- **Fixed:** Data access called a model empty when only its filters left nothing.
- **Fixed:** with the server stopped, dp showed the browser's own error.
- **Fixed:** what one person typed and could not save stayed in the bell for the next person who signed in to the same tab, and a person who may only look was told that the last change was an apply.
- **Fixed:** **Show trace** of a call in System Testing showed nothing, and a press on the question of **Take out** right after it appeared was ignored.
- **Changed:** a diagram opens with the Add list and the details panel folded. **Add** and **Details** open them, and dp remembers that.
- **Changed:** on the Characteristics page stars are set by pointing and clicking, in quarters, without a number field. The gap is in the **Details** of a row, not in a column.
- **Changed:** empty places, wording and spacing are the same on every page, and a refusal names the permission that is missing.
- **Say in the upgrade note:** a person whose computer is set to light sees the light theme after the update. **Settings**, **Theme: Dark** brings the dark one back. The Add list and the details panel start folded for everybody who never opened or closed them: press **Add** or **Details** once, and dp remembers it.

## Questions

**None is open.**

## Questions, options and answers

### 32b, asked on 2026-12-29

The questions and options word for word, but for the name of the owner's own notes, which are not in the repository, and for the place of the page.

1. **Walk-through:** Wave 32b fixes what "a person marks while walking through" every screen of the demo (about 45 screens and dialogs). How do you want to do the marking?
   - **I prepare, you mark (Recommended):** I take a picture of every screen, put my own marks on them, and publish one page on [the web] that only you can open. You add, drop or change marks, then I fix them. The wave pauses once, early on.
   - **I mark alone:** I walk all screens, fix what I mark, and show you before and after pictures ahead of the merge. No early pause, but the wave file asks for a person's marks, so the review file will say that nobody but me marked.
   - **You walk the app first:** I start the demo hub on your computer and wait. You send me your marks as a list, and I add mine. This takes the most of your time and gives the truest picture.
   - **Answer: "I prepare, you mark (Recommended)".**
2. **UI revamp:** Your [notes] of 2026-12-19 want a UI revamp before 1.0.0 (light theme, panel tabs, model tables, pinned diagrams, selection glow) and leave open whether it replaces Wave 32b. The committed plan says 32b has no new features and 1.0.0 has no light theme. What should happen now?
   - **32b as planned, revamp later (Recommended):** 32b stays a polish pass: spacing, words, empty states, small faults. The revamp stays in your [notes], and you decide its time separately. If it comes before 1.0.0, it has to run before the accessibility audit (28b).
   - **32b, then a revamp wave:** Same 32b. I also write a plan for a new wave between 32b and 28b from your notes, with the light theme, and change the documents that rule it out. 0.15.0 gets clearly larger.
   - **32b plus the light theme:** The light theme is built in this wave. Every colour moves into the tokens in two sets, and overlays, pictures and the export need both. The wave about doubles, and decision MOD-14 changes.
   - **Answer: "32B plus light theme + the revamp wave".** Read as: the light theme now, and a wave file for the rest of the revamp, to run before 28b. The owner approved the plan that said so.
3. **Small faults:** Earlier release walks left small faults where the fix changes what the app does, not only its look or words. The wave file says to ask you first. Which may I fix in 32b?
   - **The eight clear faults (Recommended):** Typed text lost in 3 places (new decision title, half-typed assumption, refused table row or diagram name). Import page ignores Escape. Escape that ends input-method typing closes pages. "Build the draft" and Undo offered to people the server refuses. A refused rule limit hidden in a folded preset. A flow opening at 17% to 25% zoom beside an overlay.
   - **Look and words only:** None of these are fixed now. They stay in the list of known faults, and the wave is smaller and safer. The flow that opens too small to read is on the README's first steps, so new people will keep meeting it.
   - **The eight and new controls too:** Also adds a button that lets all paused calls go on, a way to open the map of the code digests, and a notice of files dp could not delete when a person is removed. These are small new features, which the wave file rules out.
   - **Answer: "The eight clear faults (Recommended)".**

The owner also approved the choices of the plan: the theme follows the computer at first; the dark theme stays as it is; a picture takes the theme on screen and an export has the switch; chosen colours stay as stored; the switch is at the foot of the sidebar (mark 45b moved it into **Settings**); the words of the list above; and pushing, merging and the merge row without another stop when the reviews leave nothing open.

### The owner's marks with words of their own

Written on the page of the walk-through on 2026-12-29, word for word. All other marks were answered "yes".

- **02b** (the diagram opens small): "Collapse the add list when opening up for the first time. User can click the expand option to navigate around. Also collapse the details page unless the user clicks the button to expand it."
- **02c** ("Put the figure inside Attachments and use the normal gaps."): "Don't understand - What is the figure you are referring to." The answer: the line "Project files: 3.1 KB of 500.0 MB", the room that attached files take. It was done as suggested.
- **34a** (narrower columns for the stars, so that Why fits): "Go with the suggestion - But also remove the Gap column. Remove the numerical entering of stars in this page - it should be just a hover over and click and a proper animation if im increasing or decreasing the stars for a specific entry. Only once I click I should be able to apply the stars im setting."
- **36a** (the name of a note on a line of its own): "Name on a line of its own and the description below it. But ensure there's an indent on the description of the note so it doesn't appear on the same vertical as the note name"
- **42a** (the normal gap): "Go with your suggestion. Question why does it say KB from description instead of number of words? Users would only understand number of words not number of KB/etc." The answer: the limit behind the box counts bytes, and the page repeated it. It counts words now.
- **45b** (keep the foot of the sidebar in place, with the theme switch in it): "Theme is set in a settings not in the homepage directly."
- **57a** (shorter menus so that the table fits, "Runs the hub" as the heading): "Keep it dynamic but ensure it's not taking too much space. You can remove "their role everywhere: [role]" When the user's role everywhere is given right there. Also instead of "Role everywhere" call it "Role""

### 32a, asked while planning it (2026-12-20)

1. The question, word for word:

   > Wave 32a must look exactly the same with today's values. Planning found six CSS declarations in three window-size rules (ui/src/styles/layout.css) that never take effect today, because stylesheets loaded later override them:
   >
   > - the Add palette narrowing to 152 px (window ≤1100) and 140 px (≤900);
   > - its item padding at ≤900 px wide and ≤720 px tall;
   > - the help card at 360 px (≤900);
   > - the flow name at 160 px (≤1100).
   >
   > What should 32a do with them?

   - Options:
     - **Keep, list for 32b (Recommended):** 32a converts them as they are, still without effect and marked with a comment. Nothing on screen changes, and 32b's polish pass decides whether they should work.
     - **Make them work in 32a:** On smaller windows the palette narrows and the help card and flow name shrink, as the rules intended. The look changes at ≤1100 and ≤900 px, which the wave's rule otherwise forbids.
     - **Delete them in 32a:** The six declarations are removed. Nothing on screen changes, and what they meant to do is recorded only in the wave file for 32b.
   - **Answer: Keep, list for 32b.**


## Feedback

_None yet._
