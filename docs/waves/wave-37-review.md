# Wave 37 review: Diagrams a reader can understand

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 37, Diagrams a reader can understand; PRO-25 is new, changes to MOD-15, MOD-16, MOD-20 and REC-05       |
| **Release**   | 0.14.0 (with Waves 21b, 29 and 36), the first of its group                                              |
| **Branch**    | `feat/w37-diagram-clarity`, in a worktree of its own (37a and 37b together)                             |
| **Merge**     | not merged yet                                                                                          |
| **Size**      | planned M; built as M: about 2,400 lines added in `src/` and `ui/src/`, and 3,000 in `tests/` |
| **Real runs** | BMO was available: `gemma3:1b` on a local Ollama, a coding agent through the hand-off, and the canned evaluation |

## What was built

A diagram on a wiki page or in a slide is read by people who cannot ask dp what a colour or a dashed line means. Now a picture from dp says it. dp also warns about a box that nothing connects, and has a list of the questions that only a person can answer.

### 37a: the key

`ui/src/canvas/looks.ts`, `DiagramKey.tsx`, `KeySample.tsx`, `ui/src/common/diagramKey.ts`, `keyTypes.ts` (MOD-15).

1. **Key** (bottom left) replaces the legend "Colour", and every diagram has it, flows and the code level too. Its groups are boxes, symbols, colours of the overlay, lines, the steps of a flow, what a draft changes, and the marks about the design.
2. **A row is there only if the diagram draws it.** After a filter, the rows and their numbers are those of what is left.
3. **One place says how a box and a line look** (`looks.ts`). The canvas and the key both use it, so the key cannot say something else than the diagram shows. Nothing on the diagram changed by it, with one exception: a stored colour that is not a hex number, a word, `rgb()` or `hsl()`, such as an address in a file edited by hand, is now drawn as if none was set.
4. **A colour, a border, a pattern or a size that a person set by hand has no row:** dp does not know what it means, and the key says so. An arrowhead set by hand (diamond, circle, bar) has a row that only names it. A line whose colour was set by hand no longer counts under its kind.
5. The switch **Colour by kind** is in the key now. Its name and what it does are as before.

### 37a: downloaded pictures

`ui/src/canvas/picture.ts`, `PictureFrame.tsx`, `asPicture.ts`, `exportImage` in `Canvas.tsx` (PRO-25). No new dependency, no route.

6. **A title above the diagram:** what kind of diagram it is and of what, the C4 level and the day. Where they apply: the draft or older version, what it is compared with, the step of a flow, how many boxes a filter hides, what is in focus, and "Visible parts only".
7. **The key below it,** with the rows of the card and without their numbers.
8. **The switch Title and key** in the Download menu and in the right-click menu of the canvas. It is on by default, and the browser remembers it (`dp.pictureKey`). The menu stays open when it is pressed.
9. **Marks of the app stay out:** comment counts, "3 inside" and "open", the frame of a selected box, the marks of System Testing. Notes that stand on the diagram were left out before too.
10. **The whole diagram is in the picture,** also a line that runs far outside the boxes, and the arrowheads diamond, circle and bar. Both were missing from a download before.
11. **A large diagram** gives a PNG with fewer pixels, and dp says so. When the browser cannot draw it, dp says to take the SVG. Before, dp did not check what the browser gave it.
12. **The diagram in an SVG holds only the texts one sees:** no tooltips, code paths or IDs, no mark that a box has no room for, and of a text that ends in "…" only what is drawn, with the few letters under the dots. The name of the diagram, for a screen reader, is in the file also without a title.
13. **A static export** gives the same pictures. Their title also says that they come from a snapshot, with its commit, date and role.

### 37b: the rule and the list

`src/shared/rules.ts`, `src/core/rules/c4.ts`, `src/core/checklist.ts` (MOD-16, MOD-20, REC-05).

14. **`c4/unconnected`**, "Every box has a line", in the preset "C4 basics", a warning, on by default. A box is connected when it, or anything inside it, has a line to something that is not inside it, or does a step of a pipeline. A line between a box and the box around it does not count.
15. **Where dp says "not checked" instead:** in a model that has no line yet, in the shared catalog of a hub, when the steps of a pipeline cannot be read, and for a person whose role has a "Cannot see" list. It stands under **Not checked** on the Findings page and in `dp check --json`. `dp check` itself prints nothing of it.
16. **BMO is told of such a box** when it challenges a diagram of the main model, when it reviews a part, and in a round of Talk it through, so it can ask what is missing. When it challenges a draft or an older version, it is not told.
17. **The starter list "Clear diagrams"**, the third on the checklist, with six tasks. dp ticks none of them.

### The demo and the docs

Stop 5 of the tour downloads a diagram. The user guide says what the key and a picture hold, `docs/determinism.md` has the rows, and the [manual test plan](../manual-test-plan.md) has MT-DRAFT-794 to 813.

### Public surface

- **Nothing changed** in the routes, commands, flags, exit codes, permissions and `dp.*` keys (`npm run surface:check`).
- **New names that people's files can hold, and that never change:** the rule `c4/unconnected`, the starter `clear-diagrams` and its items `clear-type`, `clear-descriptions`, `clear-abbreviations`, `clear-labels`, `clear-colours` and `clear-order`.

**README:** one line under the ways to share says that a picture you send has a key. Five pictures were taken again (`overview`, `draft`, `flow`, `contract`, `ask`), because the button is now called **Key**. Five other lines are shorter, so that the page stays within its limit of 1,500 words.

## How it was checked

- **CI.** The full CI steps, run on this computer, passed on the last commit that changes code (`acd531fe`): 12,236 unit, API and command-line tests and 1,332 browser tests, with no failure. Only documentation changed after it.
- **Tests.** 141 more than before the wave (99 unit, 8 API, 34 in the browser), 10,283 in all in `tests/TESTS.csv`, where a test that runs over a list is one row. New files: `looks.test.ts`, `diagram-key.test.ts`, `picture.test.ts` and `rules-c4-unconnected.test.ts` in `tests/unit/`, and `picture.spec.ts` in `tests/browser/`.
- **Each new test was seen to fail** without the code it is for: 53 deliberate breaks of the page's code, 39 for the unit tests of the key, 20 for the rule.
- **The diagram looks as before.** Pictures of 15 scenes, before and after the last changes to the canvas, were compared pixel by pixel in Chromium and WebKit.
- **Speed.** The rule takes 5 to 8 ms on 5,020 boxes and 20,010 lines. The key of a large diagram with a comparison took about 150 ms at first and takes 4 ms now. Both have a budget in `tests/unit/scale.test.ts`.
- **The demo and the demo hub** get no finding of the new rule.
- **By hand,** on a scratch copy of the demo: the landscape, a container, a flow, a code and a draft diagram, and one of a static export opened from disk, each downloaded as SVG and PNG and looked at outside dp. The SVG of the container diagram has 3.2 MB, and had 3.9 MB before the wave.

### BMO

- **`dp bmo eval --canned`:** all 282 canned answers of the 55 cases score as before.
- **By hand-off:** `challenge` on a containers diagram with a loose container "Report Archive". An agent that knew nothing of the wave answered. All 10 statements had a source that holds, and one asks who writes to the archive and who reads it.
- **With `gemma3:1b`:** the same request ran from end to end. None of its 3 statements named a source, so dp held all three back. This model shows that nothing breaks, not that answers are good.

### The reviews

1. **Before the build:** `architect-reviewer` read the design, and a trial showed that a picture can carry a title and a key in Chromium and WebKit without a new dependency. The owner approved the plan.
2. **Security review** (`security-auditor`): nothing high; one medium finding and four low ones, all fixed. The medium one: a downloaded SVG held the tooltips and IDs of the boxes, among them texts that the picture does not show. Low: an address stored as a colour could have been loaded; a missing warning, or an acknowledgement called out of date, could tell a role that something is hidden (two findings); one slow function.
3. **Code review of the finished diff** (`code-reviewer`): one medium finding, fixed: a removed file or stage was drawn and had no row in the key. Some small ones were fixed too.
4. **`/code-review`, high:** two important findings, both fixed, with tests. With the key open, Escape closed the key and did not cancel the name of a new box. And the home page of a catalog that is served alone counted warnings that its Findings page did not have.
5. **Accessibility** (`accessibility-tester`): nine findings, all fixed, with tests. The worst: the arrow keys in the Download menu moved the selected box behind it and saved that. Also: a screen reader was not told which row of a right-click menu it is on; at 200% zoom the list of the key could have no height; and two notices that no picture came were gone after three seconds.
6. **A look at the repairs** (`code-reviewer`, `security-auditor`): nothing high or medium in security. One low finding was fixed: an SVG still held the text of a mark that its box had no room for. The code review found five small faults, all fixed, with tests: Escape closed the key and the help card at once; the list of flows did not close with Escape; a line of the diagram did not get the focus back after its right-click menu; "No picture was made" stayed after a download that worked; and in a very low window the key covered the values of the dock. A second look at these repairs found two side effects, fixed too: in a static export a line of a box could stay hidden after a download, and an open help card took the Escape that was meant for a page or a menu.
7. **A check of this file and of the changed docs against the code** (`code-reviewer`): twelve sentences were not exact, and are corrected.

## Differences from the wave file

1. **A person whose role has a "Cannot see" list never gets the warning.** The wave file counts a line to a hidden part and judges the rest. The security review showed that a warning which is missing then tells such a person that the box has a line to something they cannot see. dp now says "not checked" to all of them.
2. **"Not checked" also when a pipeline's steps cannot be read,** because dp would otherwise warn about boxes that do them.
3. **BMO is told of the finding** (`challenge`, the reviews and Talk it through). The wave file did not ask for it.
4. **The page of a static export has the key and no title.** The title is on the pictures downloaded from it.
5. **The larger model did most of the work** (Opus, where the wave file planned Sonnet), because taking a picture of a page behaves differently in each browser.
6. **"Stop and ask if":** neither case came up.

## Limits and not verified

### The key

1. **The marks of System Testing have no row.** The strip above the diagram and the run log explain them.
2. **The overlay Technology** counts a box under its first technology only, as its colour does.
3. **An added file on a code diagram** has no mark of its own, so it has no row.
4. **A mark that its box has no room for** still has its row. On the demo's diagram of the Payments Service that is "Sensitive data: restricted", from the Session Cache.
5. **Some lines differ by colour only:** a synchronous API, a database and a pipeline are solid lines, on the diagram and so in the key. The dashed grey line for relationships of parts inside the boxes is faint (about 2.2 to 1 against the card).
6. **While a flow plays in a small window,** its card can cover the key.

### The pictures

7. **An SVG uses the fonts of the computer it is opened on.** Where they are missing, a line of text can be a little longer or shorter.
8. **An ID with a broken character** (half an emoji, only possible after an edit by hand) ends in "The picture could not be made".

### The rule

9. **In a model with one system,** whose containers only talk to each other, the system gets the warning. That is right by the rule, and someone who has not drawn the people and neighbours yet may find it early.
10. **While you draw boxes first and lines later,** the number on the Findings button goes up and comes down again.

### Older, seen on the way, not changed

11. The arrowhead of an added line, and that of a step already played, keeps the colour of its kind, grey when it has none. "Solid", set by hand on a kind of line that is drawn dashed, stays dashed.
12. With the bell open, Escape in a text field closes the bell and takes the focus out of the field. The other small menus of the toolbar have no arrow keys. Both are in the plan of [Wave 28](wave-28-quality-for-1-0.md), whose accessibility audit comes before 1.0.0.

**Not tried:** Firefox (it does not start on this computer), Safari itself (WebKit through Playwright was used), a screen reader, a picture that is really too large for the browser (a stand-in was used), an SVG in a vector editor, and a picture while a call is held in System Testing.

## Notes for the release entry

- **Added:** every diagram has a **Key** that explains its boxes, symbols, colours, lines and marks, flows and code diagrams too.
- **Added:** a downloaded picture has a title, the day and that key. A switch leaves them out.
- **Added:** a warning for a box with no line (`c4/unconnected`, in "C4 basics").
- **Added:** the starter list "Clear diagrams" on the checklist.
- **Fixed:** a downloaded picture had no diamond, circle and bar arrowheads and cut off lines that run far outside the boxes. For a PNG that is too large for the browser, dp now says so.
- **Fixed:** with the Download menu open, the arrow keys moved the selected box. The right-click menu tells a screen reader which row it is on, and the list of flows closes with Escape.
- **Fixed:** an address stored in place of a colour is no longer loaded by the browser.
- **Changed:** the button **Colour** at the bottom left is now **Key**. The switch **Colour by kind** is in it.
- **Changed:** comment counts, the frame of a selected box and other marks of the app are no longer in a downloaded picture.
- **Say in the upgrade note:** "C4 basics" is on by default, so an existing project can get new warnings from `c4/unconnected`. A CI job with `dp check --strict` or `--fail-on warn` then fails. The rule can be switched off, and a finding acknowledged.

## Questions

**None is open.** The questions of this wave were asked and answered before the build, below.

## Questions, options and answers

Answered by the owner on 2026-12-27. The id was OQ-CAN-1.

1. **Can a person leave the title and key off a downloaded picture?** Recommended: no, always both, because a picture is read away from dp, and a bare one can be cropped or edited. The other choice: a switch, which is less surprising for someone who pastes the picture under a heading of their own. **Answer:** "You can leave title/key to be left off": a switch, on by default.
2. **Is the warning for a box with no lines on by default?** Recommended: yes, in "C4 basics", as the C4 model lists missing relationships among the common problems; it gives existing projects new warnings on upgrade. The other choice: the preset "Structure", which a team has to choose. **Answer:** "Yes go with best decision on this": on by default, in "C4 basics".

### More questions, answered by the owner on 2026-12-27

The facts were read at `a9efc81d`. All answers are the recommended choice.

1. **OQ-MOD-6: does a box that only does steps of a pipeline count as connected?** As the wave was first written, the rule warned about 15 boxes of the demo: Statement Job with its 10 components, and Pipeline Worker with its 3. No line touches them, but each does a step of a line that is a pipeline. Recommended: yes, and so does what holds it. The other choice: every box needs a line of its own, and the demo gets 15 warnings or new lines. **Answer:** "Yes, it counts".
2. **OQ-MOD-7: does the warning speak in a model that has no line at all, and in a hub's catalog?** A catalog has no lines by nature: all 6 parts of the demo hub's catalog would be warned about, and so would the first box of every new project. Recommended: neither; dp says once, as "Not checked", that there is no line yet. Other choices: only the catalog is spared; warn everywhere. **Answer:** "Neither".
3. **OQ-CAN-2: which marks of the app stay out of a downloaded picture?** A picture also held the number of open comments, "3 inside" and "open", the frame of a selected box, and the marks of System Testing. Recommended: leave them out; marks about the design stay and the key explains them. Other choices: the picture stays as on screen; only boxes and lines. **Answer:** "Leave them out".
4. **OQ-CAN-3: does the title carry a date?** Recommended: the day of the download, because a picture on a wiki page gets old without saying so; the switch takes it away too. The other choice: no date, so that the same diagram always gives the same file. **Answer:** "Day of the download".
5. **OQ-REC-1: the name and the items of the new list.** The app already has "Design review", which is something else. Recommended: "Clear diagrams". Other choices: "Diagram review", "Can others read it?". Items: the six of the design, or four, without the first and the last. **Answers:** "Clear diagrams" and "These six".
6. **May the wave be merged without a stop?** The start prompt said never to push or merge without the owner's go. **Answer:** "Merge when all passes": a stop only for a real question, a finding that needs a decision, or a check that keeps failing.

## Feedback

_(empty: for the owner)_
