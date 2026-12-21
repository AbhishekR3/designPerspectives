# Wave 32: UI improvement

|                 |                                                                                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | **32a built** and merged (PR #52, merge commit `2d6b10e`, December 20, 2026; see "Part 32a as built" below); 32b planned, and runs after every other UI wave                                                                                                                                                      |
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

## Part 32a as built

Built on `feat/w32a-layout-limits` and merged into `main` through GitHub PR #52 (merge commit `2d6b10e`) on December 20, 2026. The plan above stays as the plan; this part says what exists and where it differs.

### What was built

1. **The limits in one file.** `ui/src/layoutLimits.ts` holds the 21 limits of the table above in `LAYOUT_LIMITS` (today's values), and each one's label, meaning, unit and slider range in `LIMIT_INFO`.
   - It also holds pure helpers:
     - `windowRules` (the four window attributes and their media queries);
     - `canvasClass` (`data-cw`);
     - `defaultPanelWidth` (`clamp(min, share × window, max)`, held inside the drag bounds);
     - `storedPanelWidth` (a width read from storage);
     - `panelLayout` (what `usePanels.ts` computed inline: which panel is open, how wide, the grid columns);
     - `layoutCssVars`.
   - It has no imports, so the unit test and the browser fixtures import it directly.
   - `ui/src/hooks/useLayoutLimits.ts` is the store. `usePanels.ts` and `App.tsx` read the limits only from it, and only the development tuner writes it.
2. **Window-size rules as attributes.** `installWindowClasses()` in `ui/src/common/windowClasses.ts` is called from `main.tsx` before the first render, so the app, the hub pages and the static export all get it.
   - It sets `data-compact`, `data-narrow`, `data-tiny` and `data-short` on `<html>` from `matchMedia`, with the query strings the CSS had, and follows window changes.
   - It only toggles attributes (the export's page allows `style-src 'self'` only).
   - The eight `@media` window rules in `layout.css`, `dialogs.css`, `pages.css` and `home.css` became the same rules behind `:where(:root[data-…])`, in the same place. The variables block became `:root:where([data-short])`. Specificity and order are unchanged, so the six declarations that never applied still do not; each carries a comment that points to 32b.
   - The only `@media` rules left are the two for `prefers-reduced-motion`.
3. **Clamped panel defaults.** The default widths of the sidebar and the right panel are `clamp(min, share × window, max)`.
   - They ship with min equal to max (250 and 320), so nothing changes until someone widens the range.
   - `tokens.css` has `--layout-left-default`, `--layout-right-default` and `--layout-resizer` for the `.app` grid before the inline style applies; a test keeps them equal to `layoutCssVars()`.
   - A double-click on a resizer now forgets the stored width (`storage.remove`, new in `preferences.ts`) instead of storing 250.
   - A click on a resizer stores nothing, and a press that moves 2 px or less counts as a click. Before, a click stored the width shown, even one the window had squeezed, and that would have frozen a relative default.
4. **The development tuning panel.** `ui/src/dev/LayoutTuner.tsx` is loaded only by `main.tsx` under `npm run dev` (`import.meta.env.DEV`, typed in `ui/src/buildFlags.d.ts`).
   - A "Layout limits" button opens a non-modal panel with a slider and a number field per limit, applied live.
   - Values are remembered in the browser (`dp.dev.layoutLimits`; only finite values inside each range are read back). They are applied before the app's first render, so `compactWindow`, which is read once at load, applies on reload.
   - It also has Reset all, Forget panel choices (clears the remembered panel widths, open states and palette choice, then reloads), Copy values (the `LAYOUT_LIMITS` literal and the `tokens.css` lines), Move to the other side, and warnings for limits that are out of order.
   - Keys pressed in it do not reach the app's shortcuts. Three keys still go first to listeners the app sets on the whole window: Ctrl/Cmd+S, which every page answers (CAN-12); Escape, which first closes an open menu, card, dialog or page of the app (a second Escape closes the panel); and Tab, which an open dialog of the app keeps inside that dialog.
   - Production builds leave it out: a unit test checks that its marker strings are in neither bundle and that each assets folder still holds three files.
5. **Two dev server fixes** in `ui/vite.config.ts`; builds are unaffected.
   - `/api` is proxied with `changeOrigin: false`. The short string form had turned it on, so `dp serve` saw Host `127.0.0.1:8765` with Origin `localhost:5173` and refused every change under `npm run dev`, sign-in included ("Cross-origin requests are not allowed.").
   - `cors: false`. Vite's default answered CORS for any localhost origin, so a page on another localhost port could read the project's answers (the model, the code files) through the dev server.
6. **Tests.**
   - `tests/unit/layout-limits.test.ts` (28 tests):
     - the helpers equal the old code at dcafaa8, copied into the test, so no git history is needed: the window queries, the canvas classes for every width from 0 to 2,000, and the panel arithmetic over 2,772 combinations of width, choices and stored values;
     - a wish outside the drag bounds is held inside them;
     - every shipped value sits on its tuner slider's steps;
     - the CSS uses only the attribute forms and the declared `--layout-*` variables;
     - no old constant is left;
     - the bundles hold three files each and none of the tuner's markers.
   - `tests/browser/fixtures.ts` has `sizeTo()`: resize, then wait until the attributes agree with the media queries.
   - `layout.spec.ts` has 14 new tests:
     - the floor and the panels at 1024, 1280, 1440 and 1920 px;
     - a right panel dragged as far as it goes;
     - a double-click on a resizer gives back the default width and forgets the stored one;
     - a click on a resizer without a drag stores nothing, a press that moves 2 px is still a click, and a move of 3 px is a drag;
     - the four attributes at their edges;
     - no tuner on the production page.
   - `export.spec.ts` and `hub.spec.ts` have one new test each: `data-narrow` in an exported page, and the hub home at 900 and 901 px.

### Differences from the plan

- **`main.tsx` is not the planned one line.** Under `npm run dev` the first render waits for the tuner (`import(…).then(mount).catch(warn).finally(render)`: if the panel fails to load, the console says so and the app still renders), and production renders at once. With the planned line the tuner loaded after the first render, so a saved `compactWindow` never applied.
- **`storedPanelWidth()` is a helper in `layoutLimits.ts`** instead of a rule inside `usePanels.ts`, so the unit test can hold it to the old code.
- **`defaultPanelWidth` computes in CSS `clamp()` order:** a minimum above the maximum wins, as in the `--layout-*` variables.
- **The sidebar's default share is 0.195**, not the planned 0.1953 (from the PR review). The tuner's slider moves in steps of 0.005, and 0.1953 was not one of them, so the slider could neither show it nor come back to it. With the minimum equal to the maximum this changes nothing on screen; the share gives 250 px at about 1,282 px instead of 1,280 px.
- **From the code review:**
  - `panelLayout` holds a wish inside the drag bounds. The app only makes wishes inside them, so nothing changes, but the tuner can move the bounds past a remembered width.
  - A click on a resizer without a drag no longer stores a width (item 3).
- **From the PR review:** a press that moves 2 px or less is a click (item 3), and `main.tsx` catches a tuner that fails to load.
- **The tuner has more than the plan listed:** "Move to the other side", the warnings, and slider values announced with their unit or share.
- **The two dev server fixes** (item 5) were not planned. The keyboard walk of the tuner found the proxy problem, and the security audit found the CORS one.
- **The agents** were the project agents of `.claude/agents/`: ui-specialist, test-automator, code-reviewer, security-auditor, accessibility-tester and docs-drift-editor. The table above names general-purpose agents.

### How it was checked

- **The look did not change.** A throwaway script (not committed) recorded the computed style and the box (to 0.01 px) of every element, with screenshots, for 326 combinations of screen and window size.
  - **Screens:**
    - diagrams with both panels open, with the rail and with the palette open;
    - a modal, the backtrack page, the help card and the Decisions page;
    - the hub home and catalog;
    - an exported page opened from disk.
  - **Sizes:** widths from 700 to 1,920 px (with 759/760, 900/901 and 1100/1101) and heights from 640 to 900 px (with 720/721).
  - **Result:** two runs before the change were identical to each other. The runs after the change, after the `main.tsx` change, after the code review fixes and after the PR review fixes were identical to them. Only a few Decisions page screenshots differed, by one colour level at most, as they also did between the two runs before.
- **Keyboard walk of the tuner** under `npm run dev`, on a demo project and on a hub (Playwright, keyboard only; the script is not committed). It passed before and after the accessibility fixes and the CORS change:
  - Tab reaches the button; Enter opens the panel with focus on its heading;
  - the arrow keys change the right panel, the canvas class and `data-narrow` live, and the hub home goes to one column;
  - Escape returns focus to the button;
  - Delete pressed in the tuner leaves the selected box alone;
  - the values survive a reload, and `compactWindow` 1300 starts the right panel collapsed at 1280 px;
  - Copy values gives the 21 keys and the three `tokens.css` lines, and the status says "Copied";
  - Forget panel choices clears the five panel keys and keeps the tuner's values;
  - Reset all brings back today's widths;
  - the page `dp serve` serves has no tuner.
- **Existing tests.** The layout, hub, export and drafts tests passed unchanged. The full browser suite after the first step had 518 passed and 1 skipped. One more test, `line-editing.spec.ts:48`, timed out under load and passed alone; it is the flaky test known from Wave 27.
- **Builds.** A rebuild after the tuner, the tests and the proxy change left `static/` and `static-export/` byte for byte the same. `npm run surface:check` shows no change.
- **Full CI.** `CI=1 npm run ci` passed in 535 s on 310861e, after the PR review fixes and their tests:
  - 2,956 unit and API tests;
  - 536 browser tests passed and 1 was skipped: `bmo-connect.spec.ts:215`, which skips itself when the home line is not shown yet, as in Waves 16 and 27;
  - the UI build left `static/` and `static-export/` unchanged;
  - the demo, the package contents and the install check passed.
- **Code review:** with today's values, nothing that changes behaviour or the look. It raised:
  - **A race in a new browser test**, now fixed. The floor tests reload after resizing, because the right panel's start is decided at the first render.
  - **Four small points:**
    - the tuner showed the wrong result once a drag bound moved past a remembered width; fixed in `panelLayout`;
    - Ctrl/Cmd+S still reaches the app from the tuner; the docs now say so;
    - the bundle evidence was weaker than it read; it now rests on the rebuilds after the real tuner, which left the bundles byte for byte the same;
    - the reset had no test; one was added.
  - **One older behaviour:** a click on a resizer stored the width shown. Fixed: only a drag stores a width now, and a browser test holds it.
- **PR review** (`/code-review high` on PR #52): no blocking bug. It confirmed that the CSS conversion keeps every rule at the same specificity and that the panel arithmetic matches the old code. Six small points:
  - a click that drifted by a pixel still stored the squeezed width: a press that moves 2 px or less is now a click, with a browser test;
  - two comparisons with the old code read dcafaa8 from git and passed without running where the commit is missing, as in a shallow CI clone: the old text is now copied into the test;
  - the sidebar's default share, 0.1953, was not on the tuner slider's steps of 0.005: it is 0.195 now, and a test checks every shipped value against its slider's steps;
  - Escape and Tab pressed in the tuner, not only Ctrl/Cmd+S, still go first to the app's window-wide listeners: the docs now name all three (item 4; read from the code, not run);
  - kept: the tuner's stacking order, `calc(var(--z-tooltip) + 1)`. It follows the top of the `--z-*` scale, and a token of its own in `tokens.css` would put tuner text into the production CSS;
  - a failure to load or mount the tuner left an unhandled promise rejection: `main.tsx` now writes one warning and renders.
- **Accessibility check of the tuner:** six small fixes, listed in commit 7efe01f. Contrast was checked by calculation: the muted text is about 5.2:1 and the warnings about 7.1:1.
- **Security audit:** nothing rated high, medium or low in the branch.
  - The tuner is in neither bundle, and nothing new needs inline styles under the export's policy.
  - Both localStorage readers accept only finite numbers in range; no prototype pollution.
  - The proxy change does not weaken `dp serve`. Its Host check now sees the Host the browser sent, which it did not before.
  - It found two older dev-only points. Vite's default CORS answers are fixed in 20dcb7a. Running `--host` is named under Limits, along with the one information item about planted files.

### Limits

- **Left for 32b** (see Leftovers):
  - the six declarations that never apply;
  - the 1100 px mismatch: the right panel starts open at exactly 1100 px, while the compact rules apply there;
  - the Decisions page's 900 px rule, which reads the window.
- **Printing:** the narrow rules used to follow the paper width; they now follow the screen. dp has no print feature.
- **A stored 250:** a width of 250 stored by a double-click reset before 32a stays a stored choice. It shows no difference while the defaults are 250 and 320. If the defaults are made relative later, it keeps that width until the person resets again.
- **A development build ships the tuner:** `NODE_ENV=development npm run build` would include it, and the unit test's bundle check would then fail.
- **125%:** the screenshots at 125% were taken at a device pixel ratio of 1.25, which is not browser zoom. Real browser zoom was not tried.
- **Not tried:** Firefox does not start on this Mac (the export test runs in it on CI), and no real screen reader was used on the tuner.
- **Narrowest window:** the narrowest supported window stays 760 px (`tinyWindow`), as Wave 28 item 9 asks to be stated.
- **The dev server, development only:**
  - `npm run dev -- --host` puts the proxy on the network. A client there that sends a loopback Host reaches `dp serve` as if it were on this machine, as it already did before this wave. Don't use `--host` while `dp serve` has no sign-in.
  - With `fs.allow: [".."]`, a file planted in the checkout and opened through the dev server can now make changes through the proxy; before, it could only read. Planting one takes write access to the checkout.
- **No new values:** the wave ships today's numbers. Values a person picks by eye would land later as a small change to `layoutLimits.ts` and `tokens.css`.
- **BMO:** not touched, so no BMO evaluation or smoke run was done.

### Questions

None open. The one question this part raised, about the six declarations, was answered by the owner (see "Questions, options and answers").

### Notes for the release entry

- Changed: the app's screen-size limits live in one file and the CSS follows it; nothing changes on screen.
- Fixed, for contributors:
  - under `npm run dev`, every change, sign-in included, was refused as cross-origin;
  - the dev server answered CORS for pages on other localhost ports.
- Added for contributors: a tuning panel for the layout limits under `npm run dev`.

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
