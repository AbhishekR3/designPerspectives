# Wave 32: UI improvement

|                 |                                                                                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned. 32a is ready to run; 32b runs after every other UI wave                                                                                                                                                                                                                 |
| **Branch**      | `feat/w32a-layout-limits`, then later `feat/w32b-ui-polish`, each from `main`                                                                                                                                                                                                    |
| **Size**        | 32a S–M; 32b M                                                                                                                                                                                                                                                                   |
| **Release**     | 32a in 0.9.0 (with Waves 3, 16, 4, 27, 34); 32b in 0.15.0 (with Waves 35 and 28b, before 28b)                                                                                                                                                                                             |
| **Depends on**  | 32a: nothing. 32b: every wave that changes the UI, and the pre-wave items C-6 (box colours in the multi-selection panel), C-7 (the shared unsaved-work guard) and C-8 (the three small UI bugs). [Wave 28b](wave-28-quality-for-1-0.md) audits the result, so 32b runs before it |
| **Owner items** | "Overall UI improvement", needed before 1.0.0; CAN-05 (the page layout and its pixel limits, tried by eye)                                                                                                                                                                       |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

**32a:** the screen-size limits of the app live in one place, a developer can try other values by eye in a running app, and the chrome around the diagram adapts to the window with relative or clamped sizes. Diagram positions stay absolute (they are the architect's drawing and scale with zoom). **32b:** one polish pass over the finished product before the accessibility audit: spacing, empty states, wording, and the places a person marks while walking through it.

## What exists today [Fact; re-anchor first]

- The limits are TypeScript constants: `MIN_CANVAS = 420`, `TINY = 760`, `COMPACT = 1100` (`ui/src/hooks/usePanels.ts:7-11`), panel width bounds 180 to 560 and 240 to 720 (same file); `PALETTE_OPEN_FROM = 720` (`ui/src/App.tsx:102`); the canvas-size classes `data-cw` at 560, 800 and 1100 (`App.tsx:183`).
- CSS repeats some of them as `@media` rules: `max-width` 1100, 900, 759 and `max-height` 720 in `ui/src/styles/layout.css:818-864`, and 900 or 720 in `home.css`, `dialogs.css` and `pages.css`. CAN-05 says the measured attribute must be kept in step with the CSS by hand.
- Colours and the z-index scale are tokens in `ui/src/styles/tokens.css`.
- Diagram geometry (clearance, gaps, lanes) is in diagram units that scale with zoom (CAN-06); that is a different thing and stays.

## Design [Proposal]

### 32a. Layout limits and tuning

1. **One file:** `ui/src/layoutLimits.ts` holds every limit above with a one-line meaning each. `usePanels.ts` and `App.tsx` read from it.
2. **The same values as CSS variables** (`--layout-*` in `tokens.css`) for widths and clamps. CSS `@media` rules cannot read variables, so each width rule becomes either a class or `data-` attribute set from the measured size (as `data-cw` already is) or a container query on the element that changes; a unit test checks that every number left in the CSS matches `layoutLimits.ts`.
3. **Relative chrome:** panel widths become `clamp(min, share of the window, max)`; bars wrap rows (as CAN-05 already does) and react to their own width. The canvas keeps an absolute floor (below about 400 px it cannot show a diagram).
4. **A developer-only tuning panel**, shown with `npm run dev` only (`import.meta.env.DEV`): sliders for each limit, applied live, remembered in the browser, with "copy values" to paste into `layoutLimits.ts`. It is not in the production build (a test checks `static/assets/app.js` has none of its strings).
5. **Trying values:** at 1024, 1280, 1440 and 1920 px wide and at browser zoom 125%. The wave ships today's numbers; values a person chooses after trying them by eye land as a small change to `layoutLimits.ts` (listed in the review file).
6. **A style rule** in CONTRIBUTING: chrome sizes are relative or clamped; diagram units stay absolute.

### 32b. Polish pass

1. **A walk-through** of every screen in the demo hub (home, catalog, diagram, panels, drafts, Decisions, Notes, Review, Metrics, Import, System Testing, People and permissions, BMO sheet, Credentials, History). A person marks what reads badly; the wave agent lists each mark in the review file and fixes it.
2. **Consistency:** spacing on the token scale, one empty-state pattern (`common/EmptyState.tsx`), the same words for the same action everywhere, refusals that name the missing permission (Wave 26).
3. **The level-aware warnings** of MOD-16 (built in Wave 8) shown inline in the add and edit forms, never blocking a save.
4. **Leftovers:** any of C-6, C-7 and C-8 not done before the waves.
5. **No new features.** A change that needs a decision goes to [../open_questions.md](../open_questions.md) instead.

## Determinism

Not applicable (layout and wording). Nothing here uses BMO.

## Questions, options and answers

None open. Settled in CAN-05: limits in one `layoutLimits` file with CSS variables and a developer-only tuning panel; chrome relative or clamped, diagram units absolute.

## Stop and ask if

- A limit cannot become a variable or a measured class without changing what a person sees at today's sizes (32a must look the same with today's values).
- 32b would change a feature's behaviour rather than its look or words.

## Steps and agents

| #   | Step                                                                                         | Agent · model                                   | Files                                                                       | Done when                                   |
| --- | -------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------- |
| 1   | Re-anchor (each part)                                                                        | Explore · Haiku                                 | `usePanels.ts`, `App.tsx`, `ui/src/styles/*.css` (`grep -n "@media\|px"`)   | Every limit and its users listed            |
| 2   | 32a: `layoutLimits.ts`, CSS variables, measured classes or container queries, clamped panels | general-purpose · Sonnet                        | `ui/src/layoutLimits.ts` (new), `usePanels.ts`, `App.tsx`, `ui/src/styles/` | Same look at today's values                 |
| 3   | 32a: the tuning panel (dev only)                                                             | general-purpose · Sonnet                        | `ui/src/dev/LayoutTuner.tsx` (new), `main.tsx`                              | Absent from the production build            |
| 4   | 32a tests (not the authors of 2 and 3)                                                       | general-purpose · Sonnet                        | `tests/unit/layout-limits.test.ts`, `tests/browser/layout.spec.ts`          | As listed below                             |
| 5   | 32b: walk-through list, fixes                                                                | general-purpose · Sonnet, with a person marking | `ui/src/`                                                                   | Each mark fixed or named in the review file |
| 6   | Docs                                                                                         | general-purpose · Sonnet                        | as in Docs                                                                  | All docs updated                            |
| 7   | Review                                                                                       | the wave agent                                  | —                                                                           | `/code-review` (high) findings fixed        |

Only one agent builds the UI or runs browser tests at a time. After UI changes, `cd ui && npm run build` and commit `static/`.

## Required in this wave

- No route, command or file format changes (the public-surface snapshot stays the same).
- New UI (the tuning panel is dev only) can be reached with the keyboard.
- Works in a hub and in a single project.
- Static export: its build target uses the same layout limits.

## Tests

- **32a:** every limit is read from `layoutLimits.ts`; numbers in CSS match it; the production bundle has no tuning panel; browser checks at 1024, 1280, 1440 and 1920 px that the canvas keeps its floor and the panels clamp; the existing layout tests pass unchanged.
- **32b:** the browser suite passes; a check that every page has an empty state where it can be empty.

## Docs

- **decisions.md:** edit CAN-05 (limits in one file, the tuning panel, relative chrome and absolute diagram units). Current state only.
- **CONTRIBUTING** (the style rule; how to use the tuning panel), **`.claude/CLAUDE.md`** code map (`layoutLimits.ts`, `dev/`), **manual-test-plan** (the window sizes), **docs/release-1.0.0-checklist.md** (32b done before the audit).
- The wave's review file, with the walk-through list and the notes for the release entry.

## Out of scope

- A light theme (later work).
- Line routing changes (CAN-06).
- A redesign of a screen's purpose or new screens.

## Start prompt

```
Run Wave 32 of the designPerspectives plan (part 32a or 32b: say which). Read
docs/waves/README.md, then docs/waves/wave-32-ui-improvement.md, and follow them: branch
from main as the header says, run the steps with the agents and models in the table, brief
each subagent with files and line ranges and the words "never run git stash, never push",
run the checks, update the docs, and commit by path. Stop and ask me if a "Stop and ask if"
condition is met or an answer this wave needs is missing.
```
