# Wave 38: UI revamp

| | |
| --- | --- |
| **Status** | **38a built** (see "Part 38a as built" below); 38b and 38c planned, and each **starts with a discussion** (below). The owner asked for it on 2026-12-29, in the session of Wave 32b: the light theme was built there, and the rest of the revamp gets this wave |
| **Branch** | `feat/w38a-canvas`, `feat/w38b-pages`, `feat/w38c-look`, one after the other, each from `main` |
| **Size** | L in all: 38a M, 38b M–L, 38c M |
| **Release** | 0.15.0, after Wave 32b and before Wave 28b, which audits the result |
| **Depends on** | Hard: Wave 32b (the tokens of both themes, the one empty state, the spacing scale, and the marks of the walk-through, all of which were done there: [the review of Wave 32](wave-32-review.md)). Nothing waits for it but Wave 28b |
| **Owner items** | "Overall UI improvement"; the UI ideas the owner collected in November 2026 and answered questions about on 2026-12-19 |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Before building: discuss with the owner (required)

This file holds ideas in an order, not a design. What the owner has settled is under "Settled". The session that starts a part first asks what is open for that part, with `AskUserQuestion`, one or two questions at a time, each with a recommendation and its trade-off. The answers go into "Questions, options and answers" and, where they settle something, into [../decisions.md](../decisions.md), before any code.

## Goal

A person who opens a model for the first time sees quickly how its parts hang together, finds anything by its name, and always knows the next step. Nothing a feature does today is lost.

- **38a, the canvas:** selecting a box shows what it is connected to, and a box leads to everything about it.
- **38b, the pages:** the model as tables, what depends on what, a search that finds everything, and a place to start.
- **38c, the look:** one visual language in both themes, and pages that show what they are for while they are empty.

## Settled

The owner's answers of 2026-12-19, and one choice left to the assistant.

| Question | Answer | What follows |
| --- | --- | --- |
| The frame of the app: a rail of icons with full pages, or today's layout? | Today's layout: the sidebar, and pages over the diagram | A new page is a page over the diagram like Decisions (`p=…`), with a button in the toolbar and an entry in the search |
| Light theme? | Yes | Built in Wave 32b. Everything new here is drawn in both themes |
| Pinned diagrams: shared or personal? | Shared | Stored in `designperspectives.json` as a field that old versions ignore and keep; changing them needs a permission a role already has (`edit`) |
| A status on each object (future, live, deprecated, removed)? | In a draft only, never in the main model | See 38a |
| Pictures in empty states: a character, plain pictures, or text only? | Left to the assistant: no character. A faded preview of the filled page, drawn from dp's own shapes | An addition to `EmptyPage` in `ui/src/common/Empty.tsx`: inline SVG in the colours of the theme, no image files |
| Which ideas are out? | Decide later | Asked at the start of each part |

Settled before, and kept: right-angled lines (CAN-06), no live cursors, no counting of who looked at what, and no colour per lens.

## What exists today [Fact, 2026-12-29]

- **Selection:** a selected box gets a border and a quick bar. Other boxes are dimmed only in a flow step and by an overlay's Focus (`dimmed` in `ui/src/canvas/Canvas.tsx`).
- **Opening a box:** a badge says how many parts are inside; a double-click opens the one diagram of the next level (`drill-mark` in `ui/src/canvas/BoxesAndLines.tsx`). Flows through a box, its connectors, its code and its decisions are reached from other places.
- **The details panel starts folded** to a rail at the right, and the Add list to its button (Wave 32b, the owner's mark): a click on a box selects it and does not open the panel. What a person should see without opening it has to be on the canvas.
- **The element panel** is one long column of folds (`ui/src/panels/ElementPanel.tsx`). "Appears in" already lists the diagrams that show the element (MOD-08).
- **The flow panel** lists the steps, and a step is added at the end (`ui/src/panels/FlowPanel.tsx`).
- **Search** (Ctrl/Cmd+K, `ui/src/common/SearchBox.tsx`) finds elements, diagrams and pages. `GET /api/find` also searches notes, comments, decisions, roles and help, and is used by BMO's commands and `dp find`.
- **The home page** of a hub lists the projects and what needs a look. There are no pinned and no recent diagrams.
- **The model as a table** exists only as a download (`dp export csv`, PRO-24).
- **An export** is made with a command only (`dp export html`, PRO-18).

## Design [Proposal]

### 38a. The canvas

1. **Selection focus.** Selecting a box dims what is not connected to it to about 30%, and colours its lines by direction: in and out. A slow glow runs along them; with reduced motion the lines are coloured and still. Escape or a press on empty canvas ends it. In and out differ by more than colour (the arrowhead and a word in the title of the line).
2. **What a box leads to.** The badge of a box opens a small menu: the diagram inside (first, so Enter does what a double-click does today), the flows through it, its connectors, its code, the decisions about it. Each entry has its count, and an entry with nothing behind it is not listed.
3. **Tabs in the element panel:** Details, Connections, and what points at it (diagrams, flows, decisions, notes, checklist items), each a link. Connections lists each neighbour once, with how many lines are direct and how many come from parts inside.
4. **The steps of a flow** as a list that can be edited: add between two steps, move by drag and by keyboard, and a step that is a reply is shown as one.
5. **Status in a draft.** Future (added in this draft), Removed (deleted in it) and Live (unchanged) are worked out from the changes and stored nowhere. Deprecated ("stays for now, is going away") is set by a person and stored with the draft, outside the copied model. At apply the dialog lists the deprecated parts and offers a checklist item or a decision for each; the mark itself ends with the draft.

### 38b. The pages

1. **Model** (`p=model`): tables of elements, lines, technologies and flows. Every column sorts; a filter for each of: no line, in no flow, no description, no technology, no code path, changed in this draft. A row opens the element in its diagram. An edit from a table goes the same way as one in the panel.
2. **Dependencies** of one element: what uses it on the left, what it uses on the right, with direct lines and lines from parts inside counted apart. Worked out on request, no positions stored.
3. **Search:** what matches a part of a name shows at once, as today, and `GET /api/find` adds notes, comments, decisions, roles, reference notes, help and files. One form of row for each kind of thing, with the path to it on a second line, and the pinned diagrams and what was opened last while nothing is typed.
4. **Pinned and recent diagrams** on the home page and on an empty search: pinned ones are shared, recent ones are kept per browser. Small pictures drawn from the stored positions.
5. **Settings in one place:** the pages for credentials, BMO, people and roles get one way in and one side list. No page is renamed or loses its address. The dialog **Settings** of Wave 32b (the theme, for this browser only) becomes a part of it.
6. **Export from the app:** a dialog that shows the same report as `dp export html` (what is in, what is held back) and gives the one file as a download. Only where dp serves one project on this computer. The folder form stays with the command, which the dialog shows.

### 38c. The look

1. **Visual language:** one accent for selection and focus, one style for the main button of a page, a typeface with a free licence shipped with dp (no request to a font server), a faint dot grid.
2. **Boxes by zoom:** three levels of detail, so that a large diagram stays readable from far away.
3. **Technology logos** shipped with dp, each with its licence, readable in both themes.
4. **Pictures in empty states,** as settled above.
5. **Decisions that read as documents:** the title edited in place, the status as a mark, its history from git at the side. The file format stays (REC-04).
6. **History in sentences:** under each commit one line for each change, with the names as links.
7. **One help menu:** search the help, the tour, the keys, what is new in this version, licences, report a problem. A quiet notice when the server runs a newer version than the page.

## Questions still open

- **For 38c:** which of its items are in, and in which order? *Recommended: items 1, 4, 5 and 7 first; the rest if time allows.* (38a and 38b are answered below: all of their items.)
- **38c, typeface and logos:** each adds files to the package and licences to its notices. *Recommended: the typeface yes, logos only for the technologies the demo and the packs name.*
- **After 1.0.0?** If time runs out, 38c moves there.

## Part 38a as built

Built on `feat/w38a-canvas` and merged with PR #133, merge commit `ba5efd27`, December 29, 2026. 38b and 38c are not built.

### What was built

All five items of "38a. The canvas": the focus on a selected box with a switch in the Key, the menu of what a box leads to, the tabs Details, Connections and Appears in, the flow steps as a list, and the status in a draft with the mark Deprecated and the follow-ups at apply. The rules are in [decisions.md](../decisions.md), CAN-13 and DRF-08.

### Differences from the plan

- The glow along the lines is not endless: it runs twice and lasts under 5 seconds. With reduced motion there is none.
- What a box leads to is also in the quick bar and the right-click menu. A box with something else than a diagram inside has a new badge, "leads to".
- The tab **Appears in** lists diagrams, flows, decisions, the sticky notes of the diagram shown and checklist items. Comments and the notes field stay on **Details**.
- Future and Removed are worked out only against the copy of main that the draft started from, or was last updated to.
- A mark is allowed only on an element that both the draft and that copy of main have.
- The decision that apply offers is filed as proposed.

Changed after the owner's marks on the pictures ("Questions, options and answers", 5):

- The lines of a selected box keep the colour of their kind. The colours for in and out are gone; the arrowhead, the glow and the words "In" and "Out" still tell the direction.
- The bar of quick edits above a selected box can be moved, and keeps its place for every box and after a reload.
- A step of a flow is added with one button above the list, with a field for the place, and not between every two steps.
- A step is folded to its title and text and opens when it is pressed; the one just added is open.
- A neighbour on the Connections tab says how many lines it has only from two on.
- With the colours for changes on, a box marked Deprecated stays at full strength.

### Time budgets

Two new ones hold on the large model (`tests/browser/scale.spec.ts`): selecting a box in 400 ms and opening its menu in 250 ms. `tests/unit/scale.test.ts` has one for what the page works out for them.

### Limits

- Only elements can be marked Deprecated, not lines, and `dp plan` and `dp diff` do not list the marks ([planned feature A48](../planned_features.md)).
- If main removes a marked element and later uses the same ID again, the mark counts for the new one.
- While a draft is compared with something else than its start, Future and Removed have no pill.
- The bar of quick edits is moved by dragging or with the arrow keys; there is no way to move it with single clicks (WCAG 2.5.7, dragging). **Put these buttons back beside the box** is one click, and every action of the bar is also in the right-click menu or the panel.
- Moved with the arrow keys to a place that something covers, the bar stands beside the box, and the next key moves it from there. A screen reader is told why.
- The badge of a box is about 19 px high. The same menu is in the quick bar and the right-click menu.

## Part 38b as built

Built on `feat/w38b-pages` and merged with PR #NNN, merge commit `XXXXXXXX`, DATE. 38c is not built.

### What was built

All six items of "38b. The pages", in their order: the page **Model** with its four tables, the page **Dependencies**, one search over everything, pinned diagrams and "Last opened", **Settings** as the one way in, and the export of a project from the app. The rules are in [decisions.md](../decisions.md): the new entries MOD-22 and CAN-14, and HUB-03, PRO-18, MOD-14, STK-04, DRF-01 and SEC-04.

After the first pictures these were changed too, each before the owner's marks: in the search, what is called exactly what was typed stands above all other rows, a small × closes it, and its help is from the user guide, the how-to for drafts, the README, the commands and the help card only; a card of the home page shows one row of three pinned diagrams at most and is as tall as what it holds, and "Last opened" stands above the projects; a pin stands at the end of the path above the diagram; the export starts with today as its day, and its report is headed "Check before you share it".

The owner marked the pictures of 38b and 38c together on 2026-12-30 (the marks stand with the questions of 38c) and left all 14 marks on 38b as suggested. Two wishes came with them, and both are built:

- **Show all of a kind in the search.** A group of results that shows only its first rows has the button **Show all N** beside it. It opens a list of that kind alone, which can be narrowed down by typing on; Escape or **Back to all kinds** leads back. Files show up to 200, each with its places.
- **Show it, for a text that may be a secret.** In the report of an export each such text has a button that leads to the very field, row or paragraph, with the focus there. **Back to the export** brings the dialog back with its choices and ticks. What stands only in a file is named with its path.

Added to the routes, with no new permission: `PUT /api/diagrams/:key/pin` (`edit`), `GET /api/home/diagrams`, `POST /api/export` and `POST /api/export/file` (`open`, one project, from this computer). `GET /api/find` answers with `counts` and takes `files=all`, and the report of `POST /api/export` says where each flagged text is. Added to a file: `pinned` in `designperspectives.json`, written only when there is one. The surface snapshot holds the four routes for that reason.

### Differences from the plan

- There is no filter "in no diagram": it could never find anything, because every element is on a diagram. "No line" and "In no flow" take its place.
- The lines have a filter "No label", and their label and technology can be edited in the table too.
- The search finds the page Dependencies as well: of the selected element, or with none selected the page that says how to choose one.
- A pinned flow or code diagram counts like any other diagram. A code diagram has an icon in place of a picture.
- A person with `bmo.settings` and without `credentials` now reaches BMO's settings, which no page led them to before.
- In the report of an export a second flagged text with the same name is named `NAME#2`, and a text whose own ID looks like a secret `element:hidden-<12 characters>.name`. The command `dp export html` has the same names.
- The hash that `dp export html` prints for the same model is another one than before: the state holds more fields and the page is a new one.
- The page Model needs a button in the bar above the diagram, and with it the path was cut to a few letters. The path now has a row of its own wherever it does not fit beside the buttons, and the names before the last one are cut first.
- In the search a page that matches only because the typed text holds a word of it stands last.
- A code diagram whose element has no code paths cannot be pinned, because dp makes no such diagram.

### Limits known

- A hub's own pages (home, catalog) have no search, as before.
- A search over every project of a hub is written down as a planned feature (`docs/planned_features.md`).
- When something called exactly what was typed comes in from the server and the list is shorter than its box, the row that a person went to moves down by one row. Enter opens the row that is chosen, not one that came later.
- With both side panels open and a window of about 1024 to 1180 px, the pin takes up to 14 px of the name of the diagram.
- The search does not look at owners, tags and characteristics. Notes, decisions and help match whole words; names match parts of words.
- **Show all N** gives at most 1,000 results of a kind that the server finds, and 200 files. Two flagged stages of one connector are one text of the report, so **Show it** leads to the first. A comment that is typed and not sent is not asked about when **Show it** leaves its place.
- An export as a folder, or from a hub, stays with the command. dp makes one export at a time. One that was made and not downloaded is kept for at most 10 minutes; the same export made in two tabs is one file, so the first download takes it.
- The dialog does not show the file's SHA-256; the command does. One tick covers a whole text. An element whose name looks like a key keeps its ID when it is renamed, so its texts stay flagged.
- Every exported page is about 30 KB larger than before.
- A pin of a code diagram whose code paths were removed stays in the file, unseen. A pin set on main after a draft gave the element another ID does not come along. A flow made by another tool with a key like `code-review` loses its pin when its removal in a draft is taken back.
- The diagrams opened last are not remembered while `GET /api/notices` fails.
- The browser's Back button loses a technology that is half typed in a table.
- Two flows with the same key count twice in the column "Flows".
- For the keyboard: what a page covers can still be reached with Tab, the trash button of a hub card shows only under the pointer or with the focus, and the dark border of a field has a contrast of about 1.8:1. All three are older than this part.

## Stop and ask if

- An item needs a permission, a route or a file format that is not named above.
- An item would take away something a page can do today, or change a stored file for people who do not use it.
- A look cannot reach the contrast of Wave 32b's tests in one of the themes (text 4.5:1, lines and icons 3:1).

## Steps and agents (each part)

| # | Step | Agent · model | Files | Done when |
| --- | --- | --- | --- | --- |
| 1 | The discussion | the wave agent | this file, `docs/decisions.md` | The open questions of the part are answered |
| 2 | A walk through the running demo, with pictures before | the wave agent | — | What changes is marked on pictures |
| 3 | A design check, where a part adds a route, a field or a page | `architect-reviewer` | the plan of the part | No conflict with `docs/decisions.md` |
| 4 | Server and core, where needed | `typescript-pro` | `src/core/`, `src/server/`, `src/shared/types.ts` | Typecheck and unit tests pass |
| 5 | The UI, one item at a time | `ui-specialist` | `ui/src/` | Each item works by hand in both themes |
| 6 | Tests, not by the author of the item | `test-automator` | `tests/unit/`, `tests/browser/` | As listed below |
| 7 | Keyboard, names, contrast, reduced motion | `accessibility-tester` | `ui/src/` | No finding open |
| 8 | Speed on the large model, for 38a and the tables of 38b | `performance-engineer` | `tests/unit/scale.test.ts`, `tests/browser/scale.spec.ts` | The budgets hold |
| 9 | Docs | `docs-drift-editor` | as in Docs | All docs updated |
| 10 | Review | the wave agent | — | `/code-review` (high) findings fixed |

Only one agent builds the UI or runs browser tests at a time. After UI changes, `cd ui && npm run build` and commit `static/` and `static-export/`.

## Required in this wave

- Everything works with the keyboard alone, with reduced motion, in both themes, in a hub, and for a role that cannot see everything (a count says "visible parts only").
- The static export has what only shows things (focus, the tabs, the tables, dependencies) and none of what changes something.
- A new field in a file is additive; the projects under `tests/fixtures/compat/` still open and save byte for byte.
- A new route has an entry in `ROUTE_RULES` and `READ_FILTERS`; the public-surface snapshot is updated on purpose and the review file says why.
- New colours go into both blocks of `ui/src/styles/tokens.css`; new empty places use `ui/src/common/Empty.tsx`.

## Tests

- **38a:** the parts a selection dims and colours; each entry of a box's menu and its count; the steps of a flow moved by keyboard; the status of a draft worked out and never written to `workspace.json`; the browser budgets on the large model.
- **38b:** each table sorted and filtered; a role with a "Cannot see" list sees neither rows nor counts of what is hidden; pins in an old project and in a clone; the search finds one of each kind.
- **38c:** contrast in both themes; no request to another host; the pictures of an empty page are not read out.

## Docs

- **decisions.md:** CAN, MOD, HUB and PRO entries as the discussion settles them; MOD-14 only if the visual language changes it.
- **User guide**, **manual test plan**, `.claude/CLAUDE.md` (new files), the main README with its pictures, `docs/planned_features.md` for what is left out.
- The review file of the wave, with the list of what was left out and why.

## Out of scope

- A new frame of the app, live cursors, counting views, curved lines, a character.
- Any change of how lines are routed (CAN-06).

## Questions, options and answers

### Part 38a

Asked on 2026-12-29, before any code of 38a. The words are the ones that were shown.

**1. 38a, scope.** "Wave 38a (the canvas) has five items: (1) selecting a box highlights what it is connected to, (2) a menu of everything a box leads to, (3) tabs in the element panel, (4) flow steps edited as a list, (5) a status on objects in drafts. Which are in, and in which order?"

- Options: "1 to 4, then 5 if time allows (Recommended)" · "All five" · "Only 1 to 3".
- **Answer: "All five".**

**2. 38a, focus.** "Today a click on a box only selects it. With item 1, the click also fades everything not connected to it to about 30% and colours its lines by direction (in and out). People also click boxes just to rename or move them. When should the fading happen?"

- Options: "On every selection, with a switch (Recommended)": selecting one box fades the rest, the fading pauses while a box is dragged or renamed, and a switch beside "Colour by kind" in the Key turns it off for this browser · "On every selection, no switch" · "Only when asked".
- **Answer: "On every selection, with a switch (Recommended)".**

**3. 38a, Deprecated.** "In a draft, a person can mark an object Deprecated: it stays for now but is going away. You settled that main never holds a status, so the mark can't go along when the draft is applied. What should the apply dialog do with the marked objects?"

- Options: "Offer a follow-up, mark ends (Recommended)": the dialog lists the marked objects, and for each one the person picks a checklist item ("Retire X", preselected), a proposed decision, or nothing; the mark ends with the draft · "Main holds it after all" · "Just say it is lost".
- **Answer: "Offer a follow-up, mark ends (Recommended)".**

**4. 38a, the walk.** "The wave asks for a walk through the running demo with pictures before anything is built. In Wave 32b you marked such pictures on a private page. How do you want to do it for the canvas?"

- Options: "Build first, then you mark (Recommended)": before pictures are taken, all five items are built, and one private page shows before and after in both themes; the wave pauses once, before the merge · "You mark sketches first" · "No pause".
- **Answer: "Build first, then you mark (Recommended)".**

**The plan of 38a** was approved by the owner on 2026-12-29 with these choices of the assistant in it: the glow stops after at most 5 seconds; nothing fades with several boxes selected, for a box without lines, in a flow step, with an overlay's Focus or in System Testing; what a box leads to is also in the quick bar and in the right-click menu, and adds no Tab stop to each box; the tab stays while a person goes from box to box; a box that is Live has no pill, and a changed box counts as Live.

**5. The marks.** On 2026-12-29 the owner got a private page with pictures before and after, in both themes, with nine marks. Each had a suggestion.

| Mark | What was shown | Suggestion | **Answer** |
| --- | --- | --- | --- |
| 1 | What is not joined to a selected box keeps 30% of its strength | Keep | **"yes"** |
| 2 | While a box is selected, green (in) and magenta (out) replace the colours that say what kind a line is | Keep | **"While a box is selected, retain the same color of what kind of line it is."** |
| 3 | The small toolbar stands above the selected box and covers part of the neighbours there | Leave it, and look at it in 38b | **"That's okay, just ensure the selected box is movable to a different location in the screen and retains the same location if closing then reopening the box"** |
| 4 | The number on the badge counts only the parts inside, not everything the menu holds | Keep | **"yes"** |
| 5 | Each neighbour says "1 direct", also when there is only one line | Say the number only from two lines on | **"yes"** |
| 6 | "Add a step here" is always visible between two steps | Keep | **"No, don't include the add a step here like this always visible. I want it more subtle and easier to add or maybe a button on top to add a step so only one spot to do that."** |
| 7 | All fields of each step are always open | Fold a step to its title and text; the one just added opens by itself | **"yes"** |
| 8 | With the colours for changes on, a box marked Deprecated fades with its mark | Keep a marked box at full strength | **"yes"** |
| 9 | With those colours on, an added box says "Added" and not "Future" as well | Keep | **"yes"** |

Mark 3 was read as the toolbar above the box, which the mark was about. A box on the diagram could be moved before, and its place is saved.

### Part 38b

Asked on 2026-12-29, before any code of 38b. The words are the ones that were shown.

**6. 38b, scope.** "Wave 38b (the pages) has six items: (1) the model as tables, (2) dependencies of one element, (3) a search over everything, (4) pinned and recent diagrams, (5) settings with one way in, (6) export from the app. Which are in, and in which order?"

- Options: "1 to 4, then 5 and 6 if time allows (Recommended)" · "All six": everything is built before the merge, in the order 1 to 6; a larger branch, and 6 adds a new route that runs an export, which needs its own security review · "1 to 5, no export" · "Only 1 to 4".
- **Answer: "All six".**

**7. 38b, the walk.** "In 38a everything was built first, then you marked before and after pictures on one private page. Do it the same way for the pages?"

- Options: "Build first, then you mark (Recommended)": one pause, before the merge; a page that should be laid out differently is reworked after it is built · "You mark sketches first" · "No pause".
- **Answer: "Build first, then you mark (Recommended)".**

**8. 38b, export.** "Export from the app: the dialog first shows the same report as `dp export html` (what is in, what is held back, secrets to confirm). What should it make then? A browser cannot pick a folder on the computer that runs dp, so writing to a folder means typing its path."

- Options: "One file, as a download (Recommended)": dp writes nothing into any folder; only where dp serves one project on this computer, never in a hub; the folder form stays with the command · "Write a folder or a file to a typed path" · "Both" · "Download, also in a hub".
- **Answer: "One file, as a download (Recommended)".**

**9. 38b, settings.** "Settings in one place: today People and permissions, Credentials (with BMO at its foot) and the theme are reached from different buttons. What should the one way in look like? No page changes its address in either case."

- Options: "One way in first (Recommended)": the Settings button opens one dialog, the theme on top and below it a list of links to the pages the person may use; after a link you are on a page without the list · "One side list on every settings page".
- **Answer: "One way in first (Recommended)".**

**10. 38b, a filter that finds nothing.** "Model page, filters: the plan has a filter 'in no diagram'. dp computes diagrams from the model, so every element is always on one, and the filter would never find anything. What should take its place?"

- Options: "'No line' and 'In no flow' (Recommended)": "In no flow" matches most parts of a model that has few flows · "Only 'No line'" · "Nothing in its place".
- **Answer: "'No line' and 'In no flow' (Recommended)".**

**11. 38b, edits in the tables.** "Model page, editing: what may a person change in the tables themselves?"

- Options: "One cell at a time (Recommended)": name, description, technology and owner are plain text until you press a cell or Enter on it; then it becomes the same field as in the panel, with the same rules, and saves when you leave it. No pencil or field is always there. A row keeps its place while you type, although it no longer fits the filter · "One cell, and several rows at once" · "Read only".
- **Answer: "One cell at a time (Recommended)".**

**12. 38b, dependencies.** "Dependencies of one element: how far should the view look?"

- Options: "One step, press to go on (Recommended)": what depends on it through others is found by walking, not at one look · "One step, with a switch for 'everything that would notice'": in a well connected model that is nearly everything, and a line in the model does not say that a change really travels along it.
- **Answer: "One step, press to go on (Recommended)".**

**13. 38b, pins.** "Pinned diagrams are shared and stored with the model. When a person pins a diagram while a draft is shown, where does the pin go?"

- Options: "Into the version shown, like lenses (Recommended)": on main it counts at once; in a draft it becomes part of the draft and arrives on main with the apply · "Always into main" · "Pin only while main is shown".
- **Answer: "Into the version shown, like lenses (Recommended)".**

**The plan of 38b** was approved by the owner on 2026-12-29. In it, named because this file did not name them: the routes `PUT /api/diagrams/:key/pin` (`edit`), `GET /api/home/diagrams`, `POST /api/export` and `POST /api/export/file` (`open`, only from this computer, only for one project and only for a person who sees the whole project), the field `pinned` of `designperspectives.json`, and no new permission. Choices of the assistant in it: today's instant search stays and `/api/find` adds to it, because that route has no diagrams, flows or pages and matches whole words only; "No line" and "In no flow" are not offered to a role with a "Cannot see" list; what was opened last is kept in the browser by its key only.

## Start prompt

```
Run Wave 38 of the designPerspectives plan (part 38a, 38b or 38c: say which). Read
docs/waves/README.md, then docs/waves/wave-38-ui-revamp.md, and follow them: start with the
discussion the file asks for, then branch from main as the header says, run the steps with the
agents in the table, brief each subagent with files and line ranges and the words "never run
git stash, never push", run the checks, update the docs, and commit by path. Stop and ask me
if a "Stop and ask if" condition is met or an answer this wave needs is missing.
```
