# Wave 9 review: the characteristics table

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 9, characteristics table (decision MOD-14; changes to MOD-20, REC-04, DRF-01, DRF-04, PRO-18, STK-04 and COD-11) |
| **Release**   | 0.12.0 (with Waves 11, 18, 17, 19)                                                                    |
| **Branch**    | `feat/w09-characteristics-table`, in its own worktree                                                 |
| **Merge**     | PR #88, merge commit `b792aef`, December 24, 2026                                                     |
| **Size**      | planned M; built as M: about 4,000 lines added in `src/` and `ui/src/` (77 files), about 5,100 in the tests |
| **Real runs** | One hand-off run and one local run with Ollama, because the prompts change. See "BMO" below           |

## What was built

A part of the system has two sets of stars for each architecture characteristic: what it needs to be, and what it is today. One page shows both, the gap between them, why, and which decisions should change it. Any two versions can be compared, also two drafts. People set the stars; dp and BMO never do.

### Stars and who set them (`src/core/modelEdits.ts`, `src/server/routes/model.ts`)

1. **A rating row has three new fields:** `target` (the needed stars, 1 to 5 in steps of 0.25), and `by` and `date` (who last set the stars, and the day). They are in `dp.characteristics`, so there is no new `dp.*` key. A field dp does not know stays.
2. **One row for each save.** An element patch takes `characteristic: {name, rating?, target?, driving?, note?}`. The page used to send the whole list, so an open page could undo what another person rated meanwhile. The whole list still works for scripts.
3. **Only the server sets `by` and `date`,** when the current or the needed stars of a row change, not for a note or "Driving". What a request sends of them is ignored. They show only in the details of a row. The table, its CSV and Markdown, the change list, `dp diff`, History and every prompt leave them out. Where only the person or the day differs, a comparison says "the same stars, set again". The name is the signed-in one, else the git user name, as for acknowledgements.
4. **A copy drops the name and the day:** a duplicated element, and a project started from a copy of another.
5. **A container without needed stars of its own shows its system's,** marked "from the system". Nothing else is inherited.
6. **When a draft is applied,** the same stars set on both sides by different people are no conflict.

### The list of characteristics (`src/server/routes/sidecar.ts`, `ui/src/panels/SettingsDialogs.tsx`)

1. **An entry can be a quality** (`category`) and can say how it is measured (`measure`). `PUT /api/characteristics` keeps both, and every field it does not know, also through a rename.
2. **A rename reaches** the ratings, the lenses that start on it and the expected impacts of decisions. A rename onto a name that a decision uses for another characteristic is refused. A removal clears the overlay of such a lens; a decision that names it keeps the name and gets a finding.
3. **A new project has Extensibility** beside the 12, as a quality. An existing project keeps its list.
4. **Limits:** 200 entries; a new name is one line of at most 80 characters, and cannot differ from another one only by capital letters.
5. **For scripts:** a `description` left out of `PUT /api/characteristics` keeps the stored one. It cleared it before.

### The table (`src/shared/characteristics.ts`, `src/core/characteristics.ts`, `ui/src/pages/CharacteristicsPage.tsx`)

1. **`p=characteristics`** is the whole model, biggest gap first, with sort, search and "Only gaps". `p=characteristics/<element>` is one system or container with every characteristic, so an empty one can be filled in.
2. **Columns:** Needed, Current, Gap, Why, Decisions. "Driving" and "Details" are beside the name.
3. **The gap is in words:** "2 short", "met", "0.5 over", "Not rated", "Nothing needed".
4. **Hints** for six characteristics, in the table of one part, come from the coupling figures of Wave 7 and open the Metrics page at their figure. They never change a star.
5. **Vitality** is five separate figures, each with how it is calculated: parts rated, age of the ratings, age of the decisions, open findings, decisions that need a look. A figure that cannot be worked out is "not counted", with the reason.
6. **CSV and Markdown** of the rows as they show.
7. **Ways in:** a link in the element panel, the Characteristics tab of the colour dock, the right-click menu of a system or container, the Metrics page, and Ctrl/Cmd+K. The element panel has the needed stars too.

### Comparing versions (`ui/src/common/VersionPickers.tsx`, `ui/src/hooks/useModel.ts`)

1. **"Showing" and "Compared with"** on the page choose the app's own version and comparison: main, a draft, or a git version.
2. **"Compare with…"** in the menu of a draft compares it with another draft. Apply then says which one it applies.
3. **▲, ▼ and ●** mark what changed, with what it was, and a line such as "Scalability ▲1, Simplicity ▼1" sums it up.
4. **When the compared draft is discarded or applied,** the comparison ends with a message that names it. Without this, every later request would fail.

### Expected impact of a decision (`src/core/decisions.ts`, `ui/src/pages/ImpactFields.tsx`)

1. **`impacts: [Scalability:+1, Simplicity:-0.5]`** in the front matter, from -4 to +4 in steps of 0.25. The Decisions page edits it. A line that dp cannot read stays as it is written and never makes the file unreadable.
2. **The table shows "0007 +1"** beside a row, and "expected by 0008: +0.5" for a decision that is proposed, or new or changed against the version compared with.

### Elsewhere

1. **Two rules of dp's own,** both on, both warnings: `structure/many-driving` (8 or more driving characteristics on one part; a project can set another number) and `decision/impact-unknown`. dp has 61 rules now, 30 of them on in a new project.
2. **The gap as a colour overlay** (`@gap:<name>`), in the dock and as the start of a lens.
3. **Ratings read as words** in the change list and in `dp diff`: "Scalability 3, needs 4.5". The coding plan has the same words. `dp diff` showed JSON before, and the change list showed the values without their names.
4. **BMO's prompts** have the needed stars, those a container takes from its system, and a decision's expected impact.
5. **The static export** has the table, compared with nothing. Its report says how many people set stars and names the first five.
6. **Text typed in a field is saved when the browser's Back leaves the page.** This holds for text fields, the number field of the stars and the limits of a rule, also in the element panel, where such text was lost before. The rows of some lists do not have it yet (Limit 12).
7. **The demo** has needed stars, one dated rating, impacts in three decisions, a draft that changes stars, and stop 29 of the tour.

### Decisions and planned features

MOD-14 holds the decision. MOD-20, REC-04, DRF-01, DRF-04, PRO-18, STK-04 and COD-11 say what changed, and `docs/decisions-history.md` has a line for each. `docs/determinism.md` has six rows. Planned feature A42 names the needed stars as a second input. [Wave 11](wave-11-bmo-reviews.md) says what it finds ready, and [Wave 19](wave-19-lenses-for-roles.md) what it has to hide. The manual test plan has the rows MT-DRAFT-596 to MT-DRAFT-610.

### Public surface

`tests/fixtures/surface.json` changed on purpose: one route, `GET /api/characteristics` (open, as every read of a project). It gives the table of the version shown, with the version compared with. No command, flag, exit code, permission or `dp.*` key is new. Files of older versions open and save byte for byte as before (`tests/fixtures/compat/` is untouched).

**README:** a new section, "Say how good each part must be", with a picture of the table (`docs/images/characteristics.png`, taken with `npm run make-screenshots -- characteristics`). Sentences elsewhere are shorter, so that the page stays within its limit of 1,500 words.

## How it was checked

- **CI.** Every step passed on `f9c42b1`: 7,989 unit, API and CLI tests, 1,015 browser tests, the demo, the package. After that commit only documents changed, and the unit tests ran once more.
- **Time budgets.** The three test files with time budgets ran alone, as before. In the last run beside all other tests, two of their tests were over budget; alone they pass.
- **Tests.** `tests/TESTS.csv` went from 6,714 rows to 7,031. New: ten unit test files (eight `tests/unit/characteristics-*.test.ts`, `decision-impacts.test.ts` and `version-pickers.test.ts`) and two browser files (`tests/browser/characteristics.spec.ts`, `characteristics-compare.spec.ts`). Agents that did not build the feature wrote most of them. The tests for the findings below were written with the fixes.
  - The six browser tests for the last repairs of the page were run on the build from before those repairs too. Each failed there.
  - `tests/unit/scale.test.ts` asks for the table of the large generated model (210 rated parts with 12 characteristics each) compared with a draft. A look takes 25 to 79 ms once the draft is open (the first one opens it: 623 to 865 ms); the budget is 250 ms.
  - One older test, "with the keyboard: Use this fills the field…" in `interview-bmo.spec.ts`, failed about once in 200 runs. It set the address back in the moment between "Saved." and the page's own move. With that moment forced, it fails on the build of `main` too. It now waits for the move: 300 of 300.
- **By hand,** on scratch copies of the demo:
  - a hub project: a `by` and a `date` sent in a request were ignored and the server's own were stored; the other project was untouched; 3.3 stars were refused;
  - `dp check` and `dp check --strict` on the demo (both exit 0), a decision with an impact dp cannot read (a warning), and `dp diff` (it shows "Expected impact");
  - stop 29 of the tour, all 8 steps, on a new demo folder;
  - pictures of the page of one part, the whole model, a comparison and the element panel.

### BMO

The prompts change, so BMO was run three ways:

- **`dp bmo eval demo --canned`:** every canned answer scored as its kind says (180 answers, 32 cases), before and after the change of the prompts.
- **One hand-off run,** answered by an agent that saw nothing but the prompt: a question about the payments service. All 10 statements were cited, and none was held back. The prompt has the needed stars and no name or day of a rating. This run found a mistake: BMO said "no target recorded" about stars that a container takes from its system. The prompt has them now.
- **One local run** with Ollama and `gemma3:1b`: it works from end to end (5,600 tokens in, 234 out). The model is weak: none of its 3 statements was cited, and dp held 3 claims back.

### The reviews

1. **Before the build:** the `architect-reviewer` agent read the plan against the settled decisions and the code and found no conflict. The plan was changed for its findings, and the owner approved it.
2. **First code reviews** (the `code-reviewer` agent), one of the server and one of the pages.
   - The server: one important finding. A rename onto a name that was removed in the same save made a decision's expected impact mean another characteristic. Such a rename is refused now.
   - The pages: seven important findings, all fixed. The two worst: a star clicked while another version was loading went to that version, and a late answer took a person out of the version they had just opened.
3. **First security review** (the `security-auditor` agent), of the server code. Nothing high. One medium: a carriage return in the name of a characteristic could write a line of its own into a decision. Fixed, with a limit on names. Of three low ones, the limit of 200 entries came from one; rows read from files still have no limit, as before.
4. **Accessibility check** (the `accessibility-tester` agent): 12 findings. Those that must or should be fixed are fixed. Small ones that stay are under "Limits".
5. **The testers** found six places where the page or a rule of it was wrong, such as a row that stayed after its characteristic was renamed, and typed stars that the answer to an earlier click replaced. Five are fixed; the sixth is Limit 11.
6. **Second code review of the pages,** of the repairs: nine points, all fixed. The important one: an undo that waited for a star to be saved could go to a version or project chosen meanwhile.
7. **Last code review** (`/code-review`, high), on the whole diff. Two important findings, both fixed, with tests: a rename to the removed name in other capitals was not refused, and search and sort did nothing after the table could not be loaded again.
8. **Last security review** (`/security-review`), on the whole diff: no finding.

## Differences from the wave file

1. **The day is `date`, not `at`.** Acknowledgements call a day `date`, and `at` is a full time elsewhere.
2. **A save sends one row.** The wave file kept the save of the whole list. An open page would then have undone another person's stars, and recorded the wrong name.
3. **Copies drop the name and the day.** The person who copied did not rate anything.
4. **The same stars on both sides are no conflict** when a draft is applied. The wave file did not say.
5. **"Expected by" stands beside a change only for a decision that counts as new:** proposed, or accepted and new in the comparison, or with another status, other parts or other impacts there. Else every old decision would look like a promise.
6. **An impact is written with the name as the list has it** ("Scalability:+1"); the wave file had small letters. A name in other capitals is still found.
7. **Only 0.6.0 differs in quarter ratings, and it does not refuse one:** it cuts 3.25 to 3 when it saves the element's ratings. The wave file said that it refuses it, and MOD-14 that an older dp reads it as invalid.
8. **A limit on the list** (200 entries, 80 characters) was added after the security review.

## Limits and not verified

1. **An older dp drops what it does not know.** 0.6.0 to 0.11.0 drop `target`, `by` and `date` of an element when its ratings are edited there, and a row that has only needed stars goes whole. They drop `category` and `measure` when the list is saved there. They keep `impacts`. A lens on `@gap:` reads as an unknown tag group there, and `dp check` there calls it an error. An older dp also puts the names and days of ratings into BMO's prompts and `dp diff`.
2. **A name on a rating is in the model file,** so it is in the project's git history and in a static export. The export's report says so. There is no switch.
3. **An element is one merge unit.** Two drafts that rate different characteristics of the same part conflict, as before.
4. **The stars show the nearest whole star.** The number field has the quarter. A screen reader hears no star as chosen for 4.25, and the number.
5. **Stars that are not from 1 to 5 in steps of 0.25,** in a file edited by hand, are an error in `dp check`. Until somebody corrects them, a number above 1 counts as it is. One below 1, or a value that is no number, counts as not set.
6. **An element that holds such wrong stars** cannot be renamed or copied, and neither can the characteristic, until the stars are corrected. The message names the stars and not the reason. For current stars this is older than the wave.
7. **An export of the model on disk without `--date`** counts no ages: it has no day to count from. An export of a git version counts from the day of its commit.
8. **After the page is closed,** the focus goes to the Characteristics tab of the dock, also when the page was opened from the panel or the Metrics page.
9. **A comparison that ended says so once.** The next edit that works takes the message away, as it does with every error message. It stays in the list of the bell.
10. **Small points of the accessibility check that stay:** Escape in the search field closes the page, as on the Notes page.
11. **A refused save of the list of characteristics** shows as the app's message and not inside the dialog, as in every settings dialog. The dialog stays open with what was typed.
12. **Text typed in a row of a list** (trade-offs, usage, sensitive data, cost, details, data) or for a colour of one's own is still lost when the browser's Back takes the row away. This is older than the wave, and read in the code only.
13. **Not tried:** a screen reader, Safari, Firefox (the browser tests run in Chromium), and Windows (which dp does not support). No team has worked with the table yet.

## Notes for the release entry

- **Added:** needed stars beside the current ones for each architecture characteristic, with the gap between them. A Characteristics page for one part or the whole model, with search, sort, CSV and Markdown. Compare any two versions there, also two drafts. A decision can state its expected impact on characteristics. Vitality figures, hints from the coupling figures, and a colour overlay for the gap. Two new rules: too many driving characteristics on one part, and an expected impact dp cannot use. A characteristic can be marked as a quality and can say how it is measured. New projects start with Extensibility as well.
- **Changed:** the change list and `dp diff` show ratings in words. dp stores who last set the stars of a rating and the day, and shows it only in the details of the row. A save of a rating changes only that row. The list of characteristics takes at most 200 entries, and a new name is one line of at most 80 characters that differs from the others by more than capital letters.
- **Fixed:** text typed in a text field is saved when the browser's Back leaves the page. A carriage return in a value of a decision or a reference note can no longer start a line of its own. Saving the list of characteristics keeps the fields it does not know, and a characteristic that a lens starts on can be renamed.
- **For people who upgrade:** a team that shares a project should upgrade together (Limit 1). `dp check --strict` and `--fail-on warn` can fail on one of the two new rules; a project can switch each off. An existing project does not gain Extensibility: add it in the Characteristics dialog and mark it Quality.

## Questions

No question is open. Two were asked before the build, on December 24, 2026. The owner's answers as given:

- **How do people get to the page?** Answer: "No new top-bar button (Recommended)": from a box's Characteristics section, the Characteristics tab of the colour dock, the right-click menu of a system or container, the Metrics page, and Ctrl/Cmd+K.
- **What does the page show for the whole model?** Answer: "A list, biggest gap first (Recommended)".

### Questions, options and answers (from the wave file)

_The owner's words as written._

#### ★Q9.1 Scale and scope

**Analysis** [Fact]

- Ratings are stars 1 to 5 per element (quarter steps since the pre-wave change), with a "driving" flag and a note (`src/core/modelEdits.ts`).
- There is no target.
- People and lines have no ratings.

**Proposed**

- Add "needed" stars beside "current", per element.
- A container without its own target shows its system's, labelled "from the system".
- Gap = needed − current.
- Ratings on lines and flows come later (planned).

**Recommended.** Yes.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: needed stars beside current, per element, with inheritance from the system. Ratings and targets take steps of 0.25.

#### Q9.2 Expected impact in decisions

**Proposed.** A decision can say what it should do to characteristics, for example `impacts: [scalability:+1, simplicity:-1]`. The table shows that expected change beside the draft's real ratings.

**Recommended.** Yes.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: a decision can state its expected impact on characteristics.

#### Q9.3 Hints from metrics

**Recommended.** Hints only. For example, modularity from D and cycles, or testability from a coverage report. Hints never set stars.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended, with the source changed: hints come from the model's cycles and instability (Wave 7), not from distance. Hints never set stars.

#### Q9.4 More than seven driving characteristics

**Recommended.** A warning. The book suggests about seven (notes `fundamentals…md:89`).

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: more than seven driving characteristics gives a warning.

#### Q9.5 Older versions of dp

**Analysis** [Fact]. dp 0.6.1 to 0.11.0 drop the new "needed" value from an element when its ratings are edited there, because they drop keys of a rating they don't know.

**Recommended.** Accept it and say so in the release notes. A team should upgrade together.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: accept it and say so in the release notes. Only 0.6.0 also refuses an element rated 3.25.

#### OQ-MOD-2 Does dp store who set a rating, and when?

**Options**

- a. The server stores the name and the date when a rating or a needed value changes, as an acknowledgement does (MOD-19); older ratings read "not recorded". Cost: names are in the model file, its diffs and exports. BMO context packs send rating rows whole, so they must leave the name out.
- b. Nothing is stored. The Source column and the age of ratings are dropped.

**Recommended.** a.

**Owner's thinking:** You can store who set a rating a when but don't show that in the display immedaitely - just like if a user wants further info or looking at audit they should be able to view who did it

**Applied.** Option a, without the Source column: the name and the date are stored, and show only in the details of a row (Design 3).

#### OQ-MOD-3 Is vitality separate figures or one number?

**Options**

- a. Separate figures (share rated, ages, open findings, "needs a look" items), each with its formula.
- b. One number made from them with weights.

**Recommended.** a. A weight would be a number dp chose and nobody measured.

**Owner's thinking:** Go with option A

**Applied.** As recommended: separate figures (Design 2).

#### OQ-MOD-4 The rule about waiting lines between containers that scale differently

**Options**

- a. Wave 9 builds it, off by default.
- b. It becomes a planned feature.

**Recommended.** b.

**Owner's thinking:** option b

**Applied.** As recommended: planned feature A42. This wave adds no such rule.

## Feedback

_(empty: for the owner)_
