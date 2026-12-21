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

## What exists today [Fact; re-anchored on 2026-12-20 at dcafaa8]

- **The limits are TypeScript constants** in `ui/src/hooks/usePanels.ts:7-16`:
  - `MIN_CANVAS = 420`, `TINY = 760`, `COMPACT = 1100` and `RAIL = 36`;
  - the panel width bounds: 180 to 560 on the left, 240 to 720 on the right;
  - the default widths, 250 and 320, and `RESIZER = 5`.

  They are exported, but no other file imports them.
- **In `App.tsx`:** `PALETTE_OPEN_FROM = 720` (`ui/src/App.tsx:120`, a canvas width). The canvas-size classes `data-cw` switch at 560, 800 and 1100 (`App.tsx:322`), and the attribute is set at `App.tsx:1242`.
- **CSS repeats some of them as `@media` rules:**
  - `ui/src/styles/layout.css:838` (`max-width: 1100px`), `:852` (900px), `:867` (`max-height: 720px`) and `:884` (759px);
  - `dialogs.css:499` (`max-height: 720px`) and `:663` (900px);
  - `pages.css:389` (900px) and `home.css:462` (900px).

  CAN-05 says the measured attribute must be kept in step with the CSS by hand. There are no `@container` rules. The two `prefers-reduced-motion` rules in `base.css` are not size rules.
- The `data-cw` rules are at `layout.css:517-533` and `pages.css:405`.
- Colours and the z-index scale are tokens in `ui/src/styles/tokens.css`.
- Diagram geometry (clearance, gaps, lanes) is in diagram units that scale with zoom (CAN-06); that is a different thing and stays.
- **The static export build** has the same entry, `src/main.tsx`. It is built as one IIFE script with `inlineDynamicImports` (`ui/vite.export.config.ts:25-38`), and its page allows only `style-src 'self'` (`src/export/exportHtml.ts:49`).
- `import.meta.env` is used nowhere, and `ui/tsconfig.json` has `"types": []`.
- `tests/browser/layout.spec.ts` already exists (Stage P5, 24 tests, window sizes 1024, 1280 and 1440). 32a adds to it.

### Found while planning 32a [Fact unless marked]

- **Six declarations in three of `layout.css`'s media blocks never take effect.** Stylesheets load in the order tokens, base, layout, overlays, canvas, panels, dialogs, testing, pages, home (`ui/src/main.tsx:4-13`). Later files set the same properties with equal specificity, so they win:
  - `.palette` width 152px at ≤1100 and 140px at ≤900: `canvas.css:454` (168px) wins;
  - `.palette-item` padding at ≤900 wide and ≤720 tall: `canvas.css:488` wins;
  - `.help-card` width at ≤900: `dialogs.css:15` (min(400px, …)) wins;
  - `.flow-name` max-width at ≤1100: `overlays.css:17` wins.

  The rest of those blocks does apply: the user chip, the dock tabs, the sidebar padding, the `:root` size variables, the hidden palette hint and the help card's font size.
- **Specificity matters in other places too.** `.canvas-wrap[data-cw="xs"] .topbar-right` (0,3,0) beats the ≤759 rule `.topbar-right` (0,1,0) today. An attribute selector without `:where()` would reverse that.
- **At exactly 1100 px, JS and CSS disagree.** The CSS rule applies at ≤1100, while `vw >= COMPACT` opens the right panel at 1100.
- **The Decisions page** covers only the canvas column, but its 900 px rule reads the window.
- **Printing:** the narrow rules followed the paper width when printing; after 32a they follow the screen. dp has no print feature.
- **Left as they are:**
  - the `.app` fallback grid (`layout.css:4`), which repeats the default widths and the resizer, and which the inline style from `usePanels.ts:113` always overrides;
  - most other chrome, already clamped with `min()` or `calc()`: dialogs, menus, toasts, the help card, the flow card, the BMO chat and the dock;
  - the fixed sizes `.palette` 168, `.user-menu` 260, the hub rail 230 and the `.home` maximum of 1280, which work from 760 to 1920 px;
  - placement constants, which are not screen-size limits: `coveredEdges` MAX_SHARE and GAP, and the margins of the context menu, tooltip, overlay dock and checklist menu.

## Design [Proposal]

### 32a. Layout limits and tuning

1. **One file:** `ui/src/layoutLimits.ts` holds every limit above with a one-line meaning each. `usePanels.ts` and `App.tsx` read from it.
2. **The same values as CSS variables** (`--layout-*` in `tokens.css`) for widths and clamps. CSS `@media` rules cannot read variables, so each width rule becomes either a class or `data-` attribute set from the measured size (as `data-cw` already is) or a container query on the element that changes; a unit test checks that every number left in the CSS matches `layoutLimits.ts`.
3. **Relative chrome:** panel widths become `clamp(min, share of the window, max)`; bars wrap rows (as CAN-05 already does) and react to their own width. The canvas keeps an absolute floor (below about 400 px it cannot show a diagram).
4. **A developer-only tuning panel**, shown with `npm run dev` only (`import.meta.env.DEV`): sliders for each limit, applied live, remembered in the browser, with "copy values" to paste into `layoutLimits.ts`. It is not in the production build (a test checks `static/assets/app.js` has none of its strings).
5. **Trying values:** at 1024, 1280, 1440 and 1920 px wide and at browser zoom 125%. The wave ships today's numbers; values a person chooses after trying them by eye land as a small change to `layoutLimits.ts` (listed in the review file).
6. **A style rule** in CONTRIBUTING: chrome sizes are relative or clamped; diagram units stay absolute.

#### 32a as decided in planning (2026-12-20)

The six points above, made concrete. The design was checked by a planning agent against the installed Vite 7.3.8 and Rollup 4.68.3.

- **`ui/src/layoutLimits.ts`** is pure: no imports, and no `window` or `document`. Unit tests import it as `../../ui/src/layoutLimits.js`.

  | Key                                            | Value              | Meaning                                                                                                             |
  | ---------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------- |
  | `canvasMin`                                    | 420                | The canvas column never gets narrower; the side panels give way first                                               |
  | `tinyWindow`                                   | 760                | A narrower window shows no side panels. `data-tiny` is `(max-width: 759px)`                                         |
  | `compactWindow`                                | 1100               | In a narrower window the right panel starts collapsed (read at load). `data-compact` is `(max-width: 1100px)`       |
  | `narrowWindow`                                 | 900                | `data-narrow` is `(max-width: 900px)`: the hub, Decisions and backtrack layouts become one column                   |
  | `shortWindow`                                  | 720                | `data-short` is `(max-height: 720px)`: tighter controls and dialog padding                                          |
  | `paletteOpenFrom`                              | 720                | The Add palette starts open on a canvas at least this wide                                                          |
  | `canvasSmFrom`, `canvasMdFrom`, `canvasLgFrom` | 560, 800, 1100     | Canvas classes: `xs` below 560, `sm` below 800, `md` below 1100, otherwise `lg`                                     |
  | `rail`, `resizer`                              | 36, 5              | The collapsed right panel; each drag handle                                                                         |
  | `leftMin` and `leftMax`                        | 180, 560           | How far the sidebar can be dragged                                                                                  |
  | `rightMin` and `rightMax`                      | 240, 720           | How far the right panel can be dragged                                                                              |
  | `leftDefaultMin`, `Share`, `Max`               | 250, 0.1953, 250   | The default sidebar width, `clamp(min, share × window, max)`                                                        |
  | `rightDefaultMin`, `Share`, `Max`              | 320, 0.25, 320     | The default right panel width, the same way                                                                         |

- **Helpers in the same file:**
  - `windowRules(limits)` gives each attribute with its media query, as the exact strings above.
  - `canvasClass(w, limits)` gives the canvas class for a width.
  - `defaultPanelWidth(side, vw, limits)` gives a panel's default width.
  - `panelLayout(...)` is today's arithmetic from `usePanels.ts:44-60` and `:113`, moved without change.
  - `layoutCssVars(limits)` gives the CSS variables.
  - `LIMIT_INFO` holds each limit's meaning, unit and slider range.
- **The store** `ui/src/hooks/useLayoutLimits.ts` (`useSyncExternalStore`) is where `usePanels.ts` and `App.tsx` read the limits from. Only the tuner changes them.
- **The window rules** are set by `installWindowClasses()` in `ui/src/common/windowClasses.ts`, called from `main.tsx` before the first render, so the hub pages and the export get them as well.
  - It uses `matchMedia` with query strings identical to today's CSS, and `toggleAttribute` on `<html>`. Because of the export's style policy it never uses a `style` attribute or a `<style>` element.
  - Each `@media` block is replaced in place: an ordinary rule becomes `:where(:root[data-narrow]) .sidebar {…}`, and the variables block becomes exactly `:root:where([data-short]) {…}`.
  - Each selector of a list gets its own prefix. There is no `:is()` and no CSS nesting.
  - Specificity and order stay the same, so the rules that never applied still do not.
- **Relative panels, shipped neutral:** the default width rule is `clamp(min, share × window, max)`, with min equal to max, so today's 250 and 320 stay.
  - At 1280 px the shares give the same widths, so widening the range in the tuner shows a difference at once.
  - A dragged width stays in px, within the drag bounds, as today.
  - Reset clears the stored width, so the rule applies again.
- **CSS variables:** only the ones CSS reads, `--layout-left-default`, `--layout-right-default` and `--layout-resizer`, for the `.app` fallback grid.
- **The tuner** `ui/src/dev/LayoutTuner.tsx` is mounted by one line at the top level of `main.tsx`: `if (import.meta.env.DEV) void import("./dev/LayoutTuner").then((m) => m.mountLayoutTuner());`. Both builds drop that branch and the file. Nothing else imports `dev/`.
  - It has its own React root and inline styles only.
  - It is a non-modal dialog (never `aria-modal`), and keys stop at its root.
  - Each limit has a labelled slider and number. The tuner also has Reset all, "Forget panel choices" and "Copy values" (the TypeScript and the `tokens.css` lines).
  - Its values are kept in `localStorage` under `dp.dev.layoutLimits`.
- **The markers the bundle test looks for:** `dp-layout-tuner`, `dp.dev.layoutLimits` and "Layout limits (development only)".

### 32b. Polish pass

1. **A walk-through** of every screen in the demo hub (home, catalog, diagram, panels, drafts, Decisions, Notes, Review, Metrics, Import, System Testing, People and permissions, BMO sheet, Credentials, History). A person marks what reads badly; the wave agent lists each mark in the review file and fixes it.
2. **Consistency:** spacing on the token scale, one empty-state pattern (`common/EmptyState.tsx`), the same words for the same action everywhere, refusals that name the missing permission (Wave 26).
3. **The level-aware warnings** of MOD-16 (built in Wave 8) shown inline in the add and edit forms, never blocking a save.
4. **Leftovers:**
   - any of C-6, C-7 and C-8 not done before the waves;
   - from 32a (owner, 2026-12-20): the six window-size declarations that never take effect (the palette width and item padding, the help card width, the flow name width; see "Found while planning 32a"), to be made to work or removed;
   - the 1100 px mismatch between the CSS rule and the right panel's start;
   - the Decisions page's 900 px rule, which reads the window rather than the column it covers (a container query fits).
5. **No new features.** A change that needs a decision goes to [../open_questions.md](../open_questions.md) instead.

## Determinism

Not applicable (layout and wording). Nothing here uses BMO.

## Questions, options and answers

None open. Settled in CAN-05: limits in one `layoutLimits` file with CSS variables and a developer-only tuning panel; chrome relative or clamped, diagram units absolute.

Asked while planning 32a (2026-12-20):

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
