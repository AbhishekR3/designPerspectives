# Wave 27: The small batch

|                 |                                                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Owner answers applied (2026-12-20). Running in its own worktree: see [Planning notes](#planning-notes-2026-12-20). Eleven small additions that make the model easier to read, to move around in and to take elsewhere, and the rest of the slow white-space cleaning |
| **Branch**      | `feat/w27-small-batch`, from `main` 7bdcf4f (Wave 4 merged), in the worktree `designPerspectives-w27` |
| **Size**        | M–L (eleven items, each S)                                                                                                                                                                                                                                                                  |
| **Release**     | **0.9.0** (with Waves 3, 16, 4, 32a, 34); run after Wave 4                                                                                                                                                                                                                                  |
| **Depends on**  | Wave 4 (the shared CSV writer `src/shared/csv.ts`, and the line-label work it does for conditions). If Wave 4 is not merged, build the writer here and say so in the review file. [Wave 26](wave-26-review.md) (permission names). Items 6 and 7 are independent of the others |
| **Owner items** | The small batch (technology on lines, inherited owner, tag group descriptions, appears-in-diagrams, CSV) and the small decisions that landed with it: MOD-02, CAN-12, DRF-04, HUB-04, HUB-06, RUN-01, SEC-02. Plain software architecture                                                   |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

1. **Technology on connections** (a toggle): show a line's technology on the diagram.
2. **Owner inherited from the parent**: an element with no owner shows its parent's.
3. **Descriptions on tag groups**.
4. **An "appears in diagrams" list per object** in its panel.
5. **CSV export of model objects** (name, type, technology, owner, tags, parent).
6. **A "used by" badge and list on a shared resource** (MOD-02).
7. **Ctrl+S says everything is saved** (CAN-12).
8. **Recent versions first in the version picker** (DRF-04).
9. **Request logging and clearer error lines for a hub** (HUB-04).
10. **Catalog links both ways** (HUB-06).
11. **A sample cap of 1,000 characters**, with no silent cut (RUN-01), and a clearer message for a code file over 1 MB (SEC-02).
12. **The rest of the slow white-space cleaning** (found in planning; Q27.4): notes, flow-step samples, two BMO lines, BMO's cite parser, the code level's function finder, the Markdown heading rule and the help corpus's heading splitter.

## What exists today [Fact; re-anchored in the planning notes below, which win where they differ]

- The `?` help card already lists every keyboard shortcut (done, not part of this wave).
- Technology is a tag list on elements and relationships (`modelEdits.ts` rules); tag groups live in the sidecar `designperspectives.json`.
- `diagrams.ts` computes what each diagram shows from the model, so "appears in diagrams" and "used by" can be computed, not stored.
- Three waves write CSV: Wave 4 (the role × data matrix "exports as CSV"), Wave 7 (`dp metrics --csv`) and this one. **One shared writer, `src/shared/csv.ts`, is built by Wave 4** (the first of them) with the quoting and the formula-character rule below; Waves 7 and 27 call it and add no second writer. The formula rule matters because a CSV opened in a spreadsheet can run a cell that starts with `=`, `+`, `-` or `@`.
- Every edit is already written to disk at once (`Project.edit`); there is no save button. Ctrl+S falls through to the browser's Save dialog (`ui/src/hooks/useShortcuts.ts`).
- The version picker (`X-DP-Model`, `X-DP-Compare`: `main`, `draft:<id>`, `ref:<git ref>`) lists every draft and, from a git text field, any ref; it has no memory.
- The hub's request errors are logged without the project or the person; there is no request log.
- A catalog-linked element's panel has a Shared catalog section (`ui/src/panels/DataSections.tsx`) and the Catalog page lists usage (`catalog.ts`), but neither links to the other.
- Samples on relationships, stages and flow steps (`dp.example` and the flow-step sample) have a larger cap, and System Testing's "save as example" cuts a longer body to fit (`modelEdits.ts`, `ui/src/testing/`).
- A code file read or written is limited to 1 MB (`src/core/codeFiles.ts`); the refusal does not say the size.

## Why this wave runs after Wave 4

Three reasons, all about files these waves share:

- **Line labels.** Wave 4 puts a condition chip on a line; item 1 here puts the technology on a line. Both change how a line label is sized and placed (`ui/src/canvas/labelSize.ts`, `lineLayout.ts`), so one agent after the other changes the label code once, in a known order.
- **Owner cards in Wave 15.** Wave 15 proposes an `owner` card from `CODEOWNERS` for each mapped object. With the inherited owner built first, that card is skipped when the proposed owner equals what the object already shows.
- **The CSV writer.** Wave 4 writes the shared writer, so this wave does not wait for Wave 7.

## Planning notes (2026-12-20)

Planned while Wave 4 finished, and checked against `main` 7bdcf4f after Wave 4 merged. Wave 4's last commits changed three things this wave relies on: the CSV formula rule (3914815), the data access checks (a62a0c9) and most of the old white-space cleaning (0012939). The checks were a Haiku re-anchor, two explorations and an Opus design check. Where these notes and the sections below differ, these notes win.

### Anchors now [Fact]

Checked against `main` 7bdcf4f. Line numbers move as the wave lands; the names stay.

| What | Now |
| --- | --- |
| Technology on lines | Drawn on every line (`ui/src/canvas/BoxesAndLines.tsx:1103`, `:1169-1174`). The label size counts it in `labelSizeOf` (`ui/src/canvas/Canvas.tsx:546-557`) and in the fallback (`BoxesAndLines.tsx:917-918`). A lens's `showTechnology` reaches boxes only (`Canvas.tsx:418`). |
| The per-diagram setting to follow | `lineShape`: `src/core/designPerspectivesFile.ts:101-109`, `:211-221`, key order `:285`. `PUT /api/diagrams/:key/layout`: `src/server/routes/sidecar.ts:225-256`. `decorate`: `src/core/diagrams.ts:438`. The select: `ui/src/App.tsx:1654-1671`. Re-planning lines: `Canvas.tsx:513-516`. PNG and SVG copy the page: `Canvas.tsx:888`. |
| A layout field in a diff and a merge | A `laymeta:<key>` unit (`src/core/modelUnits.ts:149-151`), counted as layout only (`src/core/cliReports.ts:327`), never a conflict (`src/core/merge.ts:54`). |
| The stored owner | `ElementSummary.owner`: `src/core/modelEdits.ts:1018`. Parents: `buildIndex`, `:414-434`. Read by the diff (`src/core/diff.ts:57`, `:163-166`), backtracking (`src/core/backtrack.ts:161-164`, `:209-213`), BMO (`src/assistant/modelText.ts:110`, `:130`), the export report (`src/export/exportReport.ts:386`) and multi-select (`ui/src/panels/multiEdit.ts:45-47`). `--without owners`: `src/export/options.ts:33`. The Owner field: `ui/src/panels/ElementPanel.tsx:82`. Wave 15's CODEOWNERS card: `wave-15-guided-import-interview.md:292`. |
| Tag groups | `TagGroup`: `src/shared/types.ts:410-413`. The writer keeps a group's other keys: `designPerspectivesFile.ts:290`. POST `sidecar.ts:68-77`, PUT `:79-99`. The state copies groups field by field: `src/server/routeContext.ts:114`. The diff has no field labels for groups (`diff.ts:272`); the role branch (`:227-242`) is the pattern. `dp diff`'s Settings table: `cliReports.ts:380-382`. BMO prints groups field by field: `modelText.ts:91-93`, `:161`. |
| What a diagram shows | `mapper` and `compute()`: `diagrams.ts:110-209`. Every candidate diagram is computed once for `/api/state` (`drawnInMap`, `:259-271`, called by `diagramList`, `:472`). A flow's boxes: `src/core/flows.ts:105-113`. Opening a diagram clears the selection (`App.tsx:157-164`); opening with one follows `initialReveal` (`:406-414`). |
| CSV | `dp export html`: `src/cli.ts:804-861`, the command at `:808`. The program's `--version`: `:187`. A ref is read as `dp diff` reads it: `:545-571`. `EXPORT_EXIT` and the draft refusal: `src/export/exportHtml.ts:35`, `:112-118`. Exit codes in the surface: `scripts/surface.ts:226-235`. Tags with no sidecar group: `elementTags`, `modelEdits.ts:512-516`. The Download menu: `App.tsx:1053-1081`. A Blob with a byte order mark: `ui/src/pages/AccessPage.tsx:203-213`. Wave 19 leaves CLI reads unfiltered: `wave-19-lenses-for-roles.md:43`. |
| Badges and Incoming | `c4-badges`: `BoxesAndLines.tsx:484-518`. The panel's subtree and its Incoming list: `ElementPanel.tsx:20-31`, `:209-235`. "used by N projects": `ui/src/pages/CatalogPage.tsx:251`. |
| Ctrl+S | The code editor's key: `ui/src/panels/CodePickers.tsx:420`. `dialogOpen` and `isTyping`: `ui/src/panels/formParts.tsx:157`, `:160`. The guards: `ui/src/common/unsavedRegistry.ts:30-46`. `notify.success` is not kept in the log: `ui/src/common/notify.tsx:66-90`. The hints: `src/shared/helpHints.ts:66-80`. |
| The version picker | `ui/src/drafts/DraftList.tsx:141-253`, the git select at `:199-205`. The version in the address: `ui/src/hooks/useNavigation.ts:30-77`, `ui/src/hooks/useModel.ts:63-68`. A switch succeeds at `useModel.ts:223-224`. Browser keys: `ui/src/preferences.ts:10`. |
| Request log and error lines | `dp serve`'s flags: `src/cli.ts:215-246`. `buildApp`'s middleware: `src/server/app.ts:65-71`; its error line: `:43-57`. The hub app: `src/server/hub.ts:722-726`; forwarding: `:857-879`. `dpWho`: `src/server/auth.ts:690-698`. Error lines: `hub.ts:332`, `:455`, `:508`, `:516`, `:640`, `:703`; `auth.ts:643`, `:653`; `routeContext.ts:333`; `src/core/roles.ts:205`; `src/core/drafts.ts:403`, `:409`, `:446`, `:610`, `:650`, `:657`; `src/assistant/runTask.ts:1278`; `src/assistant/settings.ts:643`. |
| Catalog links | The Catalog page links to the copies (`CatalogPage.tsx:165-180`), reads `a` from the address (`:21`), and its wording is at `:95`. A usage entry: `src/shared/types.ts:1630`; `src/core/catalog.ts:107` puts `name` on the drift entry, and the `usedBy` entry at `:108` has none. What a sync copies: `syncFromCatalog`, `modelEdits.ts:1986`. Who sees which project: `src/server/routes/hub.ts:53-79`. |
| Samples | `EXAMPLE_MAX`: `modelEdits.ts:128`; `cleanExample`: `:232`; `cleanStages`: `:728`; `cleanAccess`, the precedent for refusing only what an edit adds: `:1885`. Flow-step samples: `flows.ts:331-344`. Sent again on every edit: `ui/src/panels/ConnectorStagePanel.tsx:18-19`, `ui/src/panels/FlowPanel.tsx:50-55`. The field: `ui/src/panels/listEditors.tsx:751-752`. The cut: `ui/src/testing/CallPanel.tsx:9`, `:134`. Tests that pin today's rule: `tests/unit/features.test.ts:101-103`, `tests/unit/drafts.test.ts:294-297`. |
| 1 MB | Saving: `src/core/codeFiles.ts:55`, `:85-88`. Opening: `src/core/codeMap.ts:446-452`. A git version is cut: `src/server/routes/code.ts:87-91` → `codeFiles.ts:380`. Planned for Wave 5: SEC-02 and `wave-05-code-search.md:44`, `:339`. |
| Slow white-space still left | Notes: `modelEdits.ts:1256`, `:1570`. Flow steps: `flows.ts:341`. BMO: `src/assistant/commands.ts:327`, `src/assistant/prompts.ts:61`, `src/assistant/citations.ts:123`. The function finder: `codeMap.ts:496-505` (tables), `:513-520` (loop). Markdown headings: `src/shared/markdown.ts:69`, `:73`. The help splitter: `src/assistant/help.ts:73`. |
| Docs | The CSV section: `docs/CONTRIBUTING.md:297`. The export row: `wave-21-static-export.md:72`. "Not built yet": `docs/manual-test-plan.md:602`, row G-18 at `:642`; the next row is MT-DRAFT-395. The tour's last chapter is 23 (`demo/README.md:305`); "Start your own" is at `:314`. The next decision numbers are MOD-18 and PRO-24: PRO-19 to PRO-23 are taken in `docs/decisions-history.md`. |

### Found in planning [Fact]

- **Technology is already drawn on every line**, with no setting (`ui/src/canvas/BoxesAndLines.tsx:1103`). A lens's "Show type and technology" reaches boxes only. "Off by default" would hide it on every existing diagram, so the setting is on by default and stored only when off (Q27.1).
- **`--version` cannot be the CSV flag.** The program has its own `--version` (`src/cli.ts:187`), which commander takes wherever it appears. The flag is `--model`, as for `dp export html`.
- **Wave 4's formula rule puts an apostrophe after a semicolon inside a cell** (3914815). A single "tags" cell (`group: value; …`) would therefore change values that start with `=`, `+`, `-` or `@`, so the CSV has one column per tag group.
- **No CSV route is needed.** The browser builds the file from `/api/state`, which the person has already read, so a later wave's hiding applies to it. Wave 19 hides by tag only and leaves CLI reads unfiltered (`wave-19-lenses-for-roles.md:38`, `:43`), so "Wave 19 adds that test" does not hold.
- **The stored owner must stay as it is.** The diff, backtracking, BMO packs (the eval case `held-payment-product-owner` expects "owner not recorded"), the export report and multi-select all read it. The shown owner is a separate computed value. The demo already shows inheritance: 27 components, 4 containers and 3 systems have no owner of their own.
- **The rule "two or more incoming lines" marks 18 of the 56 demo elements.** Counting software users only, two or more marks 14 and three or more marks 3 (Mainframe Banking System 6, E-mail System 3, Monitoring Platform 3). The owner chose three or more (Q27.2).
- **Ctrl+S.**
  - The code editor already binds it, to save to the draft (`ui/src/panels/CodePickers.tsx:420`, lowercase "s" only).
  - `useShortcuts.ts` runs only inside the diagram app, and the hub pages render outside it (`ui/src/Router.tsx`). So the shortcut is installed from `main.tsx`.
  - There is no Commit action for the help card to point to.
- **The version picker keeps nothing.** A ref typed under "Other…" is gone after use (`ui/src/drafts/DraftList.tsx:141-253`). The address holds the version, so "opens on main" means only that remembered versions never choose one.
- **The Catalog page already links to the copies** (`ui/src/pages/CatalogPage.tsx:165-180`). Only the link from a copy to its catalog entry is missing, and usage entries have no element name.
- **The log can hold no value from a path.** No route carries a secret in its path, but paths carry people's names (`/api/people/:name`), credential names and element, draft and attachment ids. The log holds the route pattern (Q27.3).
- **Older long samples would block edits.** Every stage and every flow-step sample is sent again on each edit (`ConnectorStagePanel.tsx`, `FlowPanel.tsx`), so only a new or changed sample is refused.
- **Two silent cuts.**
  - System Testing's "save as example" cuts at 8,000 characters (`ui/src/testing/CallPanel.tsx`).
  - A git version's code file over 1 MB is shown cut off (`src/server/routes/code.ts` → `codeFiles.ts`).
- **SEC-02 and Wave 5 also plan the 1 MB message.** Wave 27 runs first (0.9.0 before 0.10.0), so it builds the message, and SEC-02 and the Wave 5 file say so.
- **Wave 4 made most of the old white-space cleaning linear** (0012939). Still quadratic on long runs of spaces or line breaks (about 0.5 s at 40,000 characters, four times longer at each doubling, with a 5 MB body limit):
  - element and relationship notes;
  - flow-step samples;
  - two BMO lines (`commands.ts`, `prompts.ts`);
  - BMO's cite parser (`citations.ts`);
  - the code level's function finder (`codeMap.ts`);
  - the Markdown heading rule shared by the server and the page (`src/shared/markdown.ts`), found by the re-anchor;
  - the help corpus's heading splitter (`src/assistant/help.ts`), worse than quadratic but run on shipped docs only, also found by the re-anchor.

  The owner chose to fix all of it (Q27.4).
- **"B2 task 2" no longer exists** in `docs/planned_features.md`: A27 already describes the log. **CAN-12 already exists**, so it is edited, not added.
- **`/api/state` already computes every candidate diagram once** (`drawnInMap`, `src/core/diagrams.ts`). So a server-side "appears in" index would be cheap. The browser computes it instead, through a mirror of the rules checked against `compute()` for every diagram, so it works in the static export and follows what the person may see.

### Decided in planning

- **Inherited owner.**
  - `shownOwner` in `src/shared/owner.ts` gives the element's own owner, else the nearest ancestor's.
  - The panel shows it as the Owner field's placeholder, with "Inherited from <ancestor>" as a link.
  - `ElementSummary.owner` stays the stored value. BMO packs keep the stored owner (Q27.4).
- **Tag group descriptions.**
  - At most 200 characters, with line breaks folded.
  - The input has no `maxLength`, so a paste is never cut; the dialog shows a count and the server refuses with the length.
  - Shown as `title` and `aria-description` in the sidebar, on the overlay dock's group tabs and on the panel's tag selects.
  - `dp diff`'s Settings table gets a "What changed" column.
- **Appears in.** `appearsInIndex` in `src/shared/appearsIn.ts`, built once per state. An element lists the diagrams where it is a box. A relationship lists the diagrams where it is its own line or part of a combined line, plus flows and its connector diagram. Code diagrams are left out.
- **CSV.**
  - Columns: ID, Name, Type, Parent ID, Parent, Technology, Owner, Owner inherited from (the ancestor's ID), then one "Tag: <group>" per group (the sidecar's groups in order, then groups found only on elements).
  - Exit codes are `dp export html`'s (0 done, 1 refused, 2 no model or no such version). A draft is refused.
- **Used by.** `usedByIndex` in `src/shared/usedBy.ts`. The users of an element are the distinct sources of lines into it or anything inside it, from outside it. People are not counted, and neither is a line between an element and its own ancestor. The badge appears at 3 users, under the existing `usage` lens section, so the lens format does not change.
- **Ctrl+S.**
  - In a field that saves when left, the field is saved first, as Tab saves it.
  - A form with a Save button gets "… Use its Save button."
  - The export says "Nothing to save: this is a read-only snapshot."
  - The code editor's key check becomes case-insensitive.
- **Recent versions.** Up to 5 entries `{m, c?}` per project and person in browser storage, recorded only after a version or comparison has opened. Plain main is never recorded. A "Recent" group comes first in the Drafts section, and in the git select.
- **Request log.**
  - Each app logs the requests it answers. The hub skips the requests it passes on, marked in process and never by a header a client could send.
  - A request context (`src/core/logContext.ts`) gives error lines the project and the person, with or without `--log-requests`.
- **Catalog links.**
  - "Open in catalog" opens `#/catalog?e=<catalogId>`.
  - Usage entries gain the copy's name.
  - The panel names what the catalog keeps (the name, the description, and the technology for a container or component), as `syncFromCatalog` does.
- **Samples.**
  - A text equal to a stored sample of the same holder is accepted, at most as often as it is stored, so a long sample cannot be copied into new stages.
  - The sample fields keep a refused text and show the message.
  - `dp check` warns about each older long sample on main.
- **1 MB.** The message gives the exact byte count, and a git version's file over the limit is refused, not cut.
- **White-space.** Exact linear rewrites. The function finder skips lines over 2,000 characters: the one change in results, and Wave 5 replaces that table.
- **New decisions:**
  - MOD-18: the inherited owner and "appears in", shown and never stored;
  - PRO-24: the elements CSV (PRO-19 to PRO-23 are taken in `docs/decisions-history.md`);
  - CAN-06 takes the technology setting.
- **`/security-review` runs.** The wave adds a request log, a file write from the CLI and a new flag.

### Steps as run

The wave runs in its own worktree (`designPerspectives-w27`, from `origin/main` 7bdcf4f). The main checkout holds the owner's uncommitted edit to `docs/planned_features.md`, which Wave 4 also changed on main.

| #   | Step                                                                                              | Agent · model            |
| --- | ------------------------------------------------------------------------------------------------- | ------------------------ |
| 0   | Worktree, these notes, the questions and answers                                                  | main session             |
| 1   | Re-anchor against 7bdcf4f, the white-space search again                                           | Explore · Haiku          |
| 2a  | Request log and error lines (item 9)                                                              | general-purpose · Opus   |
| 2b  | `shownOwner`, `appearsInIndex`, `usedByIndex` (items 2, 4, 6)                                     | general-purpose · Opus   |
| 2c  | Sample cap, the 1 MB message, the rest of the white-space (items 11, 12)                          | general-purpose · Opus   |
| 2d  | Server side of technology on lines, tag group descriptions, catalog names (items 1, 3, 10)        | general-purpose · Sonnet |
| 3   | The CSV writer and `dp export csv`; `--log-requests` (items 5, 9)                                  | general-purpose · Sonnet |
| 4a  | UI: technology on lines, owner, tag groups, appears in, used by                                   | general-purpose · Sonnet |
| 4b  | UI: CSV download, Ctrl+S, recent versions, catalog links, samples                                 | general-purpose · Sonnet |
| 5   | Demo: technology off on the landscape, tag group descriptions                                     | general-purpose · Sonnet |
| 6a  | Unit tests (a different agent from the code)                                                      | general-purpose · Sonnet |
| 6b  | Browser tests (a different agent from the UI steps)                                               | general-purpose · Sonnet |
| 7   | Docs                                                                                              | general-purpose · Haiku  |
| 8   | CI, `/code-review` (high), the security review, BMO smoke runs, close                             | main session             |

## Design

1. **Technology on lines.** A display setting per diagram in the sidecar `layouts` (not model data), **on by default** (Q27.1): technology has been drawn on every line since the first proof of concept, so `lineTechnology: false` is stored only when it is turned off, and a file without it does not change. A "Technology on lines" checkbox in the diagram panel, next to the line-shape choice. The lens setting "Show type and technology" stays a box setting.
2. **Inherited owner.** Computed on read (`shownOwner`, `src/shared/owner.ts`), shown in the panel as the Owner field's placeholder with "Inherited from <ancestor>", and in the CSV. It is **not stored** as a copy, so changing the parent's owner changes the child's shown owner. An explicit owner on a child wins. The stored owner (`ElementSummary.owner`) is unchanged, so the diff, backtracking, BMO packs and the export report do not change.
3. **Tag group descriptions.** A `description` on the tag group in the sidecar (at most 200 characters, written only when not empty), edited in the tag group dialog, shown as a tooltip (and to screen readers) in the sidebar, the overlay dock and the panel's tag selects, carried through diff and merge, and named in the change list and in `dp diff`.
4. **Appears in diagrams.** A computed list in the element and relationship panels: each diagram (title, linking to it with the object selected) where an element is a box, or where a relationship is its own line or part of a combined line; flows and connector diagrams too. Computed in the browser by `appearsInIndex` (`src/shared/appearsIn.ts`), a mirror of `diagrams.ts` checked against `compute()` for every diagram.
5. **CSV export.** `dp export csv [PATH] [--model main|ref:<ref>] [--out FILE]` and "Elements as CSV" in the Download menu: one row per element, in the model's order (parents before children). Columns: ID, Name, Type, Parent ID, Parent, Technology, Owner, Owner inherited from, then one "Tag: <group>" column per tag group. Stable column order, byte-stable. It uses the shared writer `src/shared/csv.ts` (RFC 4180 quoting and the formula rule; numbers are written as they are). The Owner column holds the shown owner and "Owner inherited from" names the ancestor's ID when it is inherited, so the file says which values were typed and a spreadsheet can still filter by owner. One column per tag group, because the formula rule puts an apostrophe after a semicolon inside a cell. Elements only; relationships are not in the file. There is no route: the browser builds the file from `/api/state`, which it has already read, so a later wave's hiding applies to it; `dp export csv` reads the files, like `dp check`. The flag is `--model`, as for `dp export html` (`--version` is the program's own flag). Standard output has no byte order mark; `--out` and the download do. A draft is refused.
6. **"Used by" on a shared resource (MOD-02).** An element has one parent. A **shared resource** (a library or a service that several things use) is shown as what it is: an element used by **three or more software elements** (Q27.2: the distinct sources of lines into it or anything inside it, from outside it; people are not counted, and neither is a line from an element's own ancestor) gets a small dp-drawn "Used by N" badge on the canvas, under the `usage` lens section, and a "Used by" list at the top of Incoming in its panel (names, each linking to the element). It is computed from the relationships (`usedByIndex`, `src/shared/usedBy.ts`), never stored, and never adds a second parent. The help card and the badge's tooltip use the words "shared resource (a library or a service)". In the demo, three elements have it.
7. **Ctrl+S (CAN-12).** Ctrl+S and Cmd+S show the notice "Everything is saved; nothing to do" and stop the browser's Save dialog, on every page (installed from `main.tsx`, because the hub pages are outside the diagram app; listed in the header of `useShortcuts.ts`). In a field that saves when left, the field is saved first, as Tab saves it. A form with its own Save button is named and left alone. The code editor keeps its own Ctrl+S (save to the draft). There is no Commit action yet (Wave 17), so the help card does not point to one.
8. **Recent versions (DRF-04).** The version picker lists, per project and person, the versions and comparisons used recently first (up to five, in browser storage, `preferences.ts`; nothing on the server), then the rest: a "Recent" group in the Drafts section and in the git select, typed refs included. A page always opens on main, whatever was used last; a comparison is never remembered as the current version.
9. **Hub logging (HUB-04).** An error line written while answering a request carries the project id (in a hub) and, when sign-in is on, the person. `dp serve --log-requests` (off by default) writes one JSON line per request to standard error: time, person, project, method, **route pattern** (for example `/api/people/:name`; never a value from the path, Q27.3), status and duration; never a query string, a header, a cookie or a body. In a hub, each request gives one line. A per-hub audit file is a planned feature, not built here.
10. **Catalog links both ways (HUB-06).** A catalog-linked element's panel gets an "Open in catalog" link to that entry on the Catalog page (`#/catalog?e=<id>`; not shown in the static export, which has no catalog). On the Catalog page each entry already lists the projects that use it, each linking to the copy (only projects the person can open); the chips now also name the copy. A copy takes only the name and description (and technology, for a container or component) from the catalog; notes, cost, owner and tags are the project's own (the panel says so). The data sections say "which elements read and write it".
11. **Sample cap and a clearer 1 MB message.**
    - **RUN-01.** Samples on relationships, stages and flow steps are capped at **1,000 characters**, flow steps included. Only a new or changed sample is refused, with "too long: 1,000 characters at most (yours is N)", never cut; an older long sample sent back unchanged is kept, so it never blocks another edit, and the field keeps a refused text. System Testing's "save as example" shows the same message instead of cutting the body. `dp check` warns, naming the object and the length, for an older sample that is longer; nothing is changed on disk. Wave 13 (contracts) does not assume longer samples.
    - **SEC-02 (message only; built here, because this wave runs before Wave 5).** A code file over 1 MB is refused with its size in bytes and "Edit it outside dp" when it is saved, opened, or shown from a git version (which today is shown cut off). The allow-list for dot paths is Wave 5's.
12. **The rest of the slow white-space (Q27.4).** Exact linear rewrites of the patterns that still backtrack on long runs: element and relationship notes, flow-step samples, two BMO lines, BMO's cite parser, the Markdown heading rule (`src/shared/markdown.ts`) and the help corpus's heading splitter (`src/assistant/help.ts`; the frozen help corpus must not change). The code level's function finder skips lines over 2,000 characters (the one change in results; Wave 5 replaces that table).

## Determinism

All computed. Add rows to `docs/determinism.md`.

## Decided

- An inherited owner is shown only, never stored.
- The CSV holds elements only; add relationships when asked.
- "Used by" is computed from lines; an element still has one parent.
- Every edit is saved at once; commits are Wave 17's.

## Questions, options and answers (2026-12-20)

Asked at the end of planning, with the facts found then.

### Q27.1 Technology on lines

"Wave 27, item 1 (technology on lines): dp already draws each line's technology on every line, and has since the first proof of concept. The wave file asks for a toggle that is off by default, which would hide the technology on every existing diagram. How should the setting work?"

- **Per diagram, on by default (Recommended).** A "Technology on lines" checkbox in the diagram panel, next to Line shape. It is saved in the sidecar's layouts only when turned off, so no existing diagram or file changes.
- **Per lens.** A lens setting next to "Show type and technology", so one switch per audience applies to all diagrams. Adds a field to the lens format.
- **As written: per diagram, off.** The same checkbox, off by default. Every existing diagram loses the technology on its lines, and the demo turns it back on where it helps. Needs a release note.
- **Drop the item.** Lines keep showing their technology, with no setting.

**Answer: Per diagram, on by default.**

### Q27.2 The "used by" rule

"Wave 27, item 6 (the 'used by' badge for a shared resource): the rule as written, two or more incoming lines, marks 18 of the 56 demo elements, which the wave's own stop-and-ask calls noise. The count takes lines into the element or anything inside it, coming from outside it. Which rule should earn the badge?"

- **3+ software users (Recommended).** People are not counted. In the demo it marks 3 elements: Mainframe Banking System, E-mail System and Monitoring Platform.
- **2+ software users.** People are not counted. In the demo it marks 14 elements, including most of the API Application's components.
- **As written: 2+ of any kind.** People count as users. In the demo it marks 18 elements, including the customer and most containers.
- **No canvas badge.** Only a "Used by N" list in the element's panel, for any element with users. Nothing is drawn on the canvas.

**Answer: 3+ software users.**

### Q27.3 What a request log line holds

"Wave 27, item 9 (dp serve --log-requests, one line per request on stderr): HUB-04 says each line holds the request 'path'. Paths can hold people's names (/api/people/alice), credential names and element or draft IDs. What should a log line hold?"

- **Route pattern (Recommended).** No values from the path: enough to see what is used and what fails. HUB-04 is changed to say "route".
- **Raw path, no query string.** Exactly what HUB-04 asks for. Names and IDs end up in the log, which is the server owner's own standard error.

**Answer: Route pattern.**

### Q27.4 Optional additions

"Wave 27: which of these optional additions should the wave also do? Leave all unticked to keep the wave as written."

- **Fix all slow white-space (Recommended).** Several older text clean-ups slow down quadratically on a long run of spaces: decision fields, reference notes, BMO notes, comments and answers, and two CLI lines. A reference note has no length limit, so one 5 MB request could stall the server for minutes. This is the same lesson as Wave 4's be840e3. The output stays identical.
- **Descriptions on tag values.** Also a description for each tag value (for example "gold: 99.95% SLA"), shown in the overlay legend. This also fixes an older edit path that drops a value's extra keys.
- **Inherited owner in BMO packs.** BMO's model text would say "owner X (inherited from Y)". This changes prompt hashes and one eval case's canned answers.

**Answer: Fix all slow white-space** (only that one). When the wave started, Wave 4's 0012939 had already made decision fields, reference notes, BMO answers and the two CLI lines linear. This wave fixes what was left: see "Found in planning".

## Stop and ask if

- Inherited owner would change what a lens, a check or the checklist rule reports (it must only add a shown value).
- The technology toggle would need model data instead of a per-diagram display setting.
- The request log would have to include something that can hold a secret or a person's data (a query string, a header, a value from a path). It must not.
- The "used by" rule (three or more software users, Q27.2) shows the badge on so many elements that it becomes noise in the demo. Ask for a better rule.

## Steps and agents

As run: see [Steps as run](#steps-as-run) in the planning notes.

## Required in this wave

- No new route and no new permission: the CSV is built in the browser from `/api/state` (read with `open`) and by `dp export csv` from the files. A changed flag or command updates the surface snapshot.
- New data (tag group descriptions) is handled in `modelUnits.ts`, `diff.ts` and the three-way merge, and shows in the change list and `dp diff`.
- Works in a hub and with `--read-only`; output is byte-stable; keyboard reachable.
- The static export ([Wave 21](wave-21-static-export.md)) carries the toggle's saved state, the badge, "appears in" and the inherited owner (the UI computes them from the snapshot), and the CSV download works there; "Open in catalog" is not shown (an export has no catalog).
- Demo: technology on lines turned off on the landscape (to show the setting), descriptions on the tag groups; the demo already shows inherited owners and, with the chosen rule, three "used by" badges; the catalog links in the demo hub and the CSV download. `npm run make-demo` then changes `demo/`; commit the result. `dp check` on the demo stays free of warnings.

## Tests

- Tag group description: edit, diff, merge, change list.
- Inherited owner: shown, overridden by an explicit owner, follows a changed parent, never stored.
- Appears in diagrams: matches `diagrams.ts` for a landscape, context, container and component object.
- Used by: the badge and list appear for an element with three or more software users, not for two; people are not counted; never stored; the element still has one parent.
- CSV: column order, quoting, a cell starting with `=` and a tag value starting with `-` neutralised, same bytes twice, main and a git ref, an empty model, the parent columns, the two owner columns, one column per tag group, a draft refused, the exit codes.
- Ctrl+S and Cmd+S show the notice and no browser Save dialog opens; nothing is written by the shortcut.
- Version picker: recent versions first, a page opens on main, a comparison is not remembered as the version.
- Logging: error lines carry project and person; `--log-requests` writes one line per request with the route pattern and no path value, body, query string, header or secret; one line per request in a hub; without the flag no request line is written.
- Catalog: a copy links to its entry and back; a link to a project the person cannot open is not shown; a copy takes only name, description and technology.
- Sample cap: 1,000 characters accepted, 1,001 refused with the length, flow steps included; an older longer sample sent back unchanged is kept; "save as example" refuses instead of cutting; `dp check` warns on an older longer sample and changes nothing; a code file over 1 MB is refused with its size when saved, opened or shown from a git version.
- White-space: each rewritten pattern gives the old output on random strings and stays within a time budget on long runs; the BMO evaluation's prompt hash does not change.
- Browser: the technology toggle on and off.

## Docs

- **Decision entries:** edit MOD-02 (one parent, the "used by" badge and its rule, the wording), CAN-06 (technology on lines per diagram), CAN-12 (built), STK-04 (the new sidecar keys), MOD-08 ("appears in" follows the same rules), DRF-04 (recent versions), HUB-04 (logging; "route", not "path"), HUB-06 (links both ways, what a copy takes), RUN-01 (the cap), SEC-02 (the 1 MB message is built; the allow-list stays Wave 5's); add MOD-18 (the inherited owner and "appears in": shown, never stored) and PRO-24 (the elements CSV). State the current rule only. **README**, **CLAUDE.md**, **manual-test-plan**, **planned_features.md** (A27 says what is built), `docs/determinism.md` rows, `docs/CONTRIBUTING.md` (the request log in the security model; `dp export csv` in the CSV section), the Wave 5, 15, 19 and 21 files.

## Out of scope

- A CSV of relationships, Excel files, round-tripping a CSV back into the model.
- Per-diagram hiding of elements (a planned feature; it works against computed diagrams). It is not Wave 19's per-role hiding.
- Several parents or groups per element (the planned Groups feature).
- A per-hub audit file (planned).
- Committing from Ctrl+S (Wave 17).

## Start prompt

```
Run Wave 27 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-27-small-batch.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
