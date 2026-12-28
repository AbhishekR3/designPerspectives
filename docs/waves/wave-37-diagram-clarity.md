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

Read in the code at `d508bd04`; the app was not run.

| Problem or question                          | Today                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Title and key on a picture that leaves dp    | None. `exportImage` (`ui/src/canvas/Canvas.tsx:987`) captures the diagram's viewport only                                  |
| Key on screen                                | `ui/src/canvas/ColourLegend.tsx`: line colours and box kinds only. No line styles, arrowheads, shapes or symbols          |
| Box with no lines                            | No rule in `src/shared/rules.ts` reports it                                                                               |
| Unlabelled lines, missing technology or text | Checked: the preset `c4-basics` (`src/shared/rules.ts:801`), on by default                                                |
| Mixed levels                                 | Diagrams are computed from the model; `c4/mixed-levels` checks flows                                                      |
| Vague words                                  | `structure/entity-trap` reads the endings of names, is a suggestion, and its preset is chosen                             |
| Acronyms                                     | Not checked, on purpose (MOD-20)                                                                                          |
| Questions only a person can answer           | Not asked: neither a starter list (`STARTERS`, `src/core/checklist.ts:127`) nor `REVIEW_LIST` (`src/core/designReview.ts:54`) has them |

The note in c4-model-brown.md says the checklist "is implemented as automated checks plus a manual review step in every stage gate". That is not what is built; this wave corrects the sentence.

## Design [Proposal]

### 37a: Title and key

1. **One function says what a diagram draws.** A pure function in `ui/src/common/` takes the diagram as it is drawn (boxes, lines, the lens, the overlay, changes of a draft) and returns the key's rows: box kinds and "external", symbols, line colours, line styles (dashed for a line that stands for lower-level lines, and each style set by hand), arrowheads, overlay colours, and the marks of added, changed and removed. A row is there only if the diagram draws it.
2. **The key on screen** shows the same rows. The "Colour" button becomes **Key**, and keeps the switch "Colour by kind".
3. **Exported PNG and SVG** carry a title (the diagram's name, its C4 level and what it is of) above the diagram and the key below it. A draft or an older version is named in the title. Both are there unless the person leaves them off: the Download menu and the right-click menu have a switch **Title and key**, on by default and kept in the browser.
4. **A colour or size set by hand** has no meaning dp knows. The key does not invent one; the review list asks about it.
5. **The static export** shows the same title and key, and its downloads carry them.

The key is computed from what the person sees, so a part hidden by a role adds no row (SEC-04).

### 37b: A rule and a review list

6. **Rule `c4/unconnected`** in the preset `c4-basics`: a person, system, container or component with no line. Target the element, no key facts, class computed, severity warning, not a gap. An element counts as connected when it, or anything inside it, has a line to something that is not inside it. A line to a hidden part counts, so nothing is said that would tell a role about one.
7. **A starter list "Diagram review"** with the questions dp cannot answer: is the type and scope of each diagram clear to a reader; does each description say what the thing does, in words of the domain and not "business logic"; are acronyms explained; does each label match the direction of its line; does a colour, border or size set by hand mean something a reader is told; can the diagrams be read in order from the context down. No item of it has a rule.

The rule ID, the preset and the starter's ID and keys are stored in people's files and never change once released.

## Steps

| Step | What                                                                 | Agent             | Model  |
| ---- | -------------------------------------------------------------------- | ----------------- | ------ |
| 1    | Re-anchor the facts above                                            | Explore           | Haiku  |
| 2    | 37a: the key function, the key on screen, the exported picture       | ui-specialist     | Sonnet |
| 3    | 37b: the rule, the starter list                                      | typescript-pro    | Sonnet |
| 4    | Tests, written by another agent than the code                        | test-automator    | Sonnet |
| 5    | Keyboard and screen reader check of the Key control                  | accessibility-tester | Sonnet |
| 6    | `/code-review` at high; the wave agent reviews every diff            | the wave agent    |        |
| 7    | Demo, user guide, decisions, CLAUDE.md, README and pictures          | general-purpose   | Haiku  |

37a and 37b touch different files and can be two branches.

## Tests

- The key function: one case per kind of row, and no row for what is not drawn.
- A browser test downloads an SVG and finds the title and every key row in it; one with **Title and key** off, which has neither; one for a draft; one in the static export.
- A role with a "Cannot see" list gets no key row from a hidden part.
- `c4/unconnected`: a box with no line, a system whose only lines are its containers', a parent with lines only between its own children, a line to a hidden part, the rule switched off, an acknowledgement.
- The starter list adds once, and adding it beside another list repeats nothing.
- The surface snapshot, `tests/TESTS.csv`, the scale budgets, and `dp check` on the demo.

## Docs

MOD-20 and MOD-16 (the new rule), MOD-15 (the key), the downloads (no entry holds them yet: a new one), REC-05 (the third starter list); the user guide; `docs/determinism.md`; the manual test plan; the sentence in c4-model-brown.md. The demo tour downloads one diagram.

**Upgrade note for the release:** `c4-basics` is on by default, so a model with an unconnected box gets a new warning, and a CI job with `--strict` fails on it.

## Stop and ask if

- The exported picture cannot carry a title and key without a new runtime dependency.
- The demo model gets warnings from `c4/unconnected` that are not true problems.

## Questions, options and answers

Answered by the owner on 2026-12-27. The id was OQ-CAN-1.

1. **Can a person leave the title and key off a downloaded picture?** Recommended: no, always both, because a picture is read away from dp, and a bare one can be cropped or edited. The other choice: a switch, which is less surprising for someone who pastes the picture under a heading of their own. **Answer:** "You can leave title/key to be left off": a switch, on by default.
2. **Is the warning for a box with no lines on by default?** Recommended: yes, in "C4 basics", as the C4 model lists missing relationships among the common problems; it gives existing projects new warnings on upgrade. The other choice: the preset "Structure", which a team has to choose. **Answer:** "Yes go with best decision on this": on by default, in "C4 basics".

## Start prompt

```
Run Wave 37 (docs/waves/wave-37-diagram-clarity.md). Read docs/waves/README.md and the wave file first, and follow the rules for every wave agent. Close the wave as "Closing a wave" says. Never push or merge without my go.
```
