# Wave 37: Diagrams a reader can understand

|                |                                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Status**     | Planned, needed for 1.0.0                                                                                                        |
| **Branch**     | `feat/w37-diagram-clarity`, from `main`                                                                                          |
| **Size**       | M (37a exported pictures and the key; 37b the rule and the review list)                                                           |
| **Release**    | 0.14.0 (with Waves 21b, 29 and 36). Runs first in its group                                                                       |
| **Depends on** | Waves 8 ([review](wave-08-review.md)) and 31 ([review](wave-31-review.md)), both built                                            |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A diagram that leaves dp can be read without dp, and dp checks or asks about each common diagramming problem of the C4 model.

Sources, read on 2026-12-27: the [diagram review checklist](https://c4model.com/diagrams/checklist) and the [common diagramming problems](https://c4model.com/introduction#common-diagramming-problems). The same checklist is summed up in [../notes/c4-model-brown.md](../notes/c4-model-brown.md), "Appendix".

## What exists [Fact]

Read in the code at `a9efc81d`; the app was not run.

| Problem or question                          | Today                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Title and key on a picture that leaves dp    | None. `exportImage` (`ui/src/canvas/Canvas.tsx:987`) captures the diagram's viewport only                                  |
| Key on screen                                | `ui/src/canvas/ColourLegend.tsx`: line colours and box kinds only. No line styles, arrowheads, shapes or symbols; none on flow and code diagrams |
| Arrowheads diamond, circle and bar           | Probably missing from a downloaded picture: their definitions (`MarkerDefs`, `BoxesAndLines.tsx`) lie outside the part that is captured. To confirm by running |
| Box with no lines                            | No rule in `src/shared/rules.ts` reports it                                                                               |
| Unlabelled lines, missing technology or text | Checked: the preset `c4-basics` (`src/shared/rules.ts:801`), on by default                                                |
| Mixed levels                                 | Diagrams are computed from the model; `c4/mixed-levels` checks flows                                                      |
| Vague words                                  | `structure/entity-trap` reads the endings of names, is a suggestion, and its preset is chosen                             |
| Acronyms                                     | Not checked, on purpose (MOD-20)                                                                                          |
| Questions only a person can answer           | Not asked: neither a starter list (`STARTERS`, `src/core/checklist.ts:127`) nor `REVIEW_LIST` (`src/core/designReview.ts:54`) has them |

The note in c4-model-brown.md said the checklist "is implemented as automated checks plus a manual review step in every stage gate". That is not what is built; since 2026-12-28 the note says what is checked today and names this wave for the rest.

## Design [Proposal]

### 37a: Title and key

1. **One source for how things look.** The rules for the look of a box and a line (`BoxesAndLines.tsx`: fill, border, dash, `edgeStyle`, `edgeColor`, `dashFor`, `mix`) move into a pure file, `ui/src/canvas/looks.ts`, that the canvas and the key both use. Nothing on screen changes by it.
2. **One function says what a diagram draws.** A pure function in `ui/src/common/` takes the diagram as it is drawn (boxes, lines, the lens, the overlay, filters, changes of a draft) and returns the key's rows: box kinds and "external", symbols, line colours, line styles (dashed for a line that stands for lower-level lines, the patterns of the kinds, the guessed lines of a code diagram), arrowheads, overlay colours, the marks of added, changed and removed, and the marks about the design (conditions, contract changed, sensitive data, cost, driving, notes, connects to parts you cannot see). A row is there only if the diagram draws it.
3. **The key on screen** shows the same rows, on flow and code diagrams too. The "Colour" button becomes **Key**, and keeps the switch "Colour by kind".
4. **Exported PNG and SVG** carry a title (what kind of diagram it is and of what) above the diagram and the key below it. Under the title stand the C4 level, the draft or older version, what it is compared with, and the day of the download; it also says when a filter hides boxes, and "visible parts only" where a role sees less. Both are there unless the person leaves them off: the Download menu and the right-click menu have a switch **Title and key**, on by default and kept in the browser.
5. **Marks that belong to the app** stay out of the picture: the number of open comments, "N inside" and "open", the frame and handles of a selected box, and the marks of System Testing.
6. **A colour or size set by hand** has no meaning dp knows. The key does not invent one; the review list asks about it. A colour that should mean something is a tag, whose overlay has a key.
7. **The static export** shows the same title and key, and its downloads carry them. Its page policy lets a picture load only from `data:`.

The key is computed from what the person sees, so a part hidden by a role adds no row (SEC-04).

### 37b: A rule and a review list

8. **Rule `c4/unconnected`** in the preset `c4-basics`: a person, system, container or component with no line. Target the element, no key facts, class computed, severity warning, not a gap.
   - An element counts as connected when it, or anything inside it, has a line to something that is not inside it, or does a step of a pipeline (`elementId` in `dp.stages`). A line with a missing end counts, because `connection/missing-end` reports it.
   - Nothing is said in a hub's catalog, nor in a model without any line: there the rule is "Not checked", with that reason.
   - A line to a hidden part counts, so nothing is said that would tell a role about one. The text names the element and nothing around it.
9. **A starter list "Clear diagrams"** with the questions dp cannot answer. No item of it has a rule:
   1. Look at each diagram as a newcomer: is it clear what kind of diagram it is, and of what?
   2. Does each description say what the thing does, in words of the business, and not "business logic"?
   3. Is every abbreviation explained, or known to everyone who will read it?
   4. Does each label fit the direction of its arrow?
   5. Where a colour, a border or a size was set by hand: is its meaning written down, or should it be a tag?
   6. Can the diagrams be read in order, from the context down to the components?

The rule ID, the preset and the starter's ID and keys are stored in people's files and never change once released.

## Steps

| Step | What                                                                 | Agent             | Model  |
| ---- | -------------------------------------------------------------------- | ----------------- | ------ |
| 1    | The design against the decisions and the layering                    | architect-reviewer | Opus  |
| 2    | 37a: the looks, the key function, the key on screen, the exported picture | ui-specialist | Sonnet |
| 3    | 37b: the rule, the starter list                                      | typescript-pro    | Sonnet |
| 4    | Tests, written by another agent than the code                        | test-automator    | Sonnet |
| 5    | Keyboard and screen reader check of the Key control                  | accessibility-tester | Sonnet |
| 6    | `/code-review` at high; the wave agent reviews every diff            | the wave agent    |        |
| 7    | Demo, user guide, decisions, CLAUDE.md, README and pictures          | general-purpose   | Haiku  |

37a and 37b touch different files and are built side by side, on one branch.

## Tests

- The key function: one case per kind of row, and no row for what is not drawn.
- A browser test downloads an SVG and finds the title and every key row in it, and no comment count or selection frame; one with **Title and key** off, which has neither; one for a draft, a filter and a flow; one in the static export.
- The picture parses as XML with `<`, `&` and control characters in the names. A line routed far outside the boxes and the arrowheads diamond, circle and bar are in it.
- A role with a "Cannot see" list gets no key row from a hidden part.
- `c4/unconnected`: a box with no line, one that only does a step of a pipeline, a line with a missing end, a model without lines, a catalog, a system whose only lines are its containers', a parent with lines only between its own children, a line to a hidden part, the rule switched off, an acknowledgement.
- The starter list adds once, and adding it beside another list repeats nothing.
- The surface snapshot, `tests/TESTS.csv`, the scale budgets, and `dp check` on the demo.

## Docs

MOD-20 and MOD-16 (the new rule), MOD-15 (the key), the downloads (no entry holds them yet: a new one), REC-05 (the third starter list "Clear diagrams"); the user guide; `docs/determinism.md`; the manual test plan; the sentence in c4-model-brown.md. The demo tour downloads one diagram.

These places name this wave as planned or not built since 2026-12-28, and say what is built once it closes: "Decided, not built" and the entries MOD-15, MOD-20 and REC-05 in [../decisions.md](../decisions.md); features A and E in [../product-vision.md](../product-vision.md); section 27 of [../manual-test-plan.md](../manual-test-plan.md); [../release-1.0.0-checklist.md](../release-1.0.0-checklist.md); the feature table in [README.md](README.md).

**Upgrade note for the release:** `c4-basics` is on by default, so a model with an unconnected box gets a new warning, and a CI job with `--strict` fails on it.

## Stop and ask if

- The exported picture cannot carry a title and key without a new runtime dependency.
- The demo model gets warnings from `c4/unconnected` that are not true problems, for a reason that is not covered above.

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

## Start prompt

```
Run Wave 37 (docs/waves/wave-37-diagram-clarity.md). Read docs/waves/README.md and the wave file first, and follow the rules for every wave agent. Close the wave as "Closing a wave" says. Push, open the pull request and merge when every check passes; stop only for a real question.
```
