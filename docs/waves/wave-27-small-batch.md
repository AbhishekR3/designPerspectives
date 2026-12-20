# Wave 27: The small batch

|                 |                                                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned. Eleven small additions that make the model easier to read, to move around in and to take elsewhere. Ready after Wave 4                                                                                                                                                             |
| **Branch**      | `feat/w27-small-batch`, from `main` after Wave 4 is merged                                                                                                                                                                                                                                  |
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

## What exists today [Fact; anchors not yet checked, re-anchor first]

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

## Design

1. **Technology on lines.** A display preference per diagram in the sidecar `layouts` (not model data), off by default, in the diagram panel next to the line-shape choice.
2. **Inherited owner.** Computed on read, shown in the panel as "inherited from <parent>" and in the CSV; **not stored** as a copy, so changing the parent's owner changes the child's shown owner. An explicit owner on a child wins.
3. **Tag group descriptions.** A `description` on the tag group in the sidecar, edited in the tag group dialog, shown as a tooltip, carried through diff and merge.
4. **Appears in diagrams.** A computed list (diagram key and title, linking to it) in the element and relationship panels.
5. **CSV export.** `dp export csv [PATH] [--version main|ref:<ref>]` and a button, one row per element: id, name, type, technology, owner, tags, parent (one parent: an element has one); stable column order, byte-stable. It uses the shared writer from Wave 4 (RFC 4180 quoting; a text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe; numbers are written as they are). The owner column holds the shown owner, with the inherited one marked (for example `Payments team (inherited)`), so the file says which values were typed. Elements only; relationships are not in the file. The CSV is a read (`open`), built from the same read function as the API so that Wave 19's hiding applies to it: a row for a hidden element is absent, and a rule that hides `owner` also hides the inherited value (Wave 19 adds that test).
6. **"Used by" on a shared resource (MOD-02).** An element has one parent. A **shared resource** (a library or a service that several things use) is shown as what it is: the element whose lines come in from two or more other elements gets a small dp-drawn "used by N" badge on the canvas and a "Used by" list in its panel (names, each linking to the element). It is computed from the relationships, never stored, and never adds a second parent. The help card and the badge's tooltip use the words "shared resource (a library or a service)".
7. **Ctrl+S (CAN-12).** Ctrl+S and Cmd+S show the notice "Everything is saved; nothing to do" and stop the browser's Save dialog. The shortcut is registered in the fixed order in `useShortcuts.ts`. Committing to git is Wave 17's Commit action, not Ctrl+S; the help card says so.
8. **Recent versions (DRF-04).** The version picker lists, per project, the versions and comparisons the person used recently first (kept in browser storage, `preferences.ts`; nothing on the server), then the rest. A page always opens on main, whatever was used last; a comparison is never remembered as the current version.
9. **Hub logging (HUB-04).** An error line written by a hub carries the project id and, when sign-in is on, the person. `dp serve --log-requests` (off by default) writes one line per request to standard error: time, person, project, method, path (no query string), status; never a body, a header or a secret. A per-hub audit file is a planned feature, not built here.
10. **Catalog links both ways (HUB-06).** A catalog-linked element's panel gets an "Open in catalog" link to that entry on the Catalog page. On the Catalog page each entry lists the copies that use it by project and element name, each linking to the element in its project (only for projects the person can open). A copy takes only the name, description and technology from the catalog; notes, cost, owner and tags are the project's own (the panel says so). The data sections say "which elements read and write it" for data readers and writers.
11. **Sample cap and a clearer 1 MB message.**
    - **RUN-01.** Samples on relationships, stages and flow steps are capped at **1,000 characters**, flow steps included. The edit is refused with "too long: 1,000 characters at most (yours is N)", never cut. System Testing's "save as example" shows the same message instead of cutting the body. `dp check` warns, naming the object and the length, for an older sample that is longer; nothing is changed on disk. Wave 13 (contracts) does not assume longer samples.
    - **SEC-02 (message only).** A code file over 1 MB is refused with the size and "edit it outside dp" in the message. The allow-list for dot paths is Wave 5's.

## Determinism

All computed. Add rows to `docs/determinism.md`.

## Decided

- An inherited owner is shown only, never stored.
- The CSV holds elements only; add relationships when asked.
- "Used by" is computed from lines; an element still has one parent.
- Every edit is saved at once; commits are Wave 17's.

## Stop and ask if

- Inherited owner would change what a lens, a check or the checklist rule reports (it must only add a shown value).
- The technology toggle would need model data instead of a per-diagram display setting.
- The request log would have to include something that can hold a secret (a query string, a header). It must not.
- The "used by" rule (two or more incoming lines) shows the badge on so many elements that it becomes noise in the demo. Ask for a better rule.

## Steps and agents

| Step | Agent                                                    | Work                                                                                                                                                                                                                                                |
| ---- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Explore · Haiku                                          | Re-anchor the tag group dialog, the panels, `diagrams.ts`, the label code Wave 4 changed, Wave 4's `src/shared/csv.ts`, `useShortcuts.ts`, the version picker, the hub's logging, `DataSections.tsx`, `catalog.ts`, the sample cap in `modelEdits.ts` |
| 2    | general-purpose · Sonnet                                 | Items 1 to 4 and 6 (core, sidecar, panels, badge)                                                                                                                                                                                                   |
| 3    | general-purpose · Sonnet (a different agent)             | Item 5, `dp export csv` and the button                                                                                                                                                                                                              |
| 4    | general-purpose · Sonnet (a different agent)             | Items 7 to 11 (shortcut, picker, logging, catalog links, sample cap, messages)                                                                                                                                                                      |
| 5    | general-purpose · Sonnet (a different agent from 2 to 4) | Tests                                                                                                                                                                                                                                               |
| 6    | the wave agent                                           | `/code-review` (high); fix findings                                                                                                                                                                                                                 |

## Required in this wave

- Every new non-GET route gets a `ROUTE_RULES` entry; the CSV route is a read and needs `open`.
- New data (tag group descriptions) is handled in `modelUnits.ts`, `diff.ts` and the three-way merge, and shows in the change list and `dp diff`.
- Works in a hub and with `--read-only`; output is byte-stable; keyboard reachable.
- The static export ([Wave 21](wave-21-static-export.md)) carries the toggle's saved state and the badge (the UI computes both); the CSV needs no export row.
- Demo: the demo shows technology on lines, an inherited owner (owners set on some containers only, so the inheritance is visible), a "used by" badge, the catalog links in the demo hub and the CSV button. `npm run make-demo` then changes `demo/`; commit the result.

## Tests

- Tag group description: edit, diff, merge, change list.
- Inherited owner: shown, overridden by an explicit owner, follows a changed parent, never stored.
- Appears in diagrams: matches `diagrams.ts` for a landscape, context, container and component object.
- Used by: the badge and list appear for an element with two or more incoming lines, not for one; never stored; the element still has one parent.
- CSV: column order, quoting, a cell starting with `=` neutralised, same bytes twice, main and a git ref, an empty model, the `parent` column, owner marked inherited.
- Ctrl+S and Cmd+S show the notice and no browser Save dialog opens; nothing is written by the shortcut.
- Version picker: recent versions first, a page opens on main, a comparison is not remembered as the version.
- Logging: error lines carry project and person; `--log-requests` writes one line per request with no body, query string or secret; without the flag no request line is written.
- Catalog: a copy links to its entry and back; a link to a project the person cannot open is not shown; a copy takes only name, description and technology.
- Sample cap: 1,000 characters accepted, 1,001 refused with the length, flow steps included; "save as example" refuses instead of cutting; `dp check` warns on an older longer sample and changes nothing; a code file over 1 MB is refused with the size.
- Browser: the technology toggle on and off.

## Docs

- **Decision entries:** edit MOD-02 (one parent, the "used by" badge, the wording), CAN (Ctrl+S and saving; the new CAN-12), DRF-04 (recent versions), HUB-04 (logging), HUB-06 (links both ways, what a copy takes), RUN-01 (the cap). State the current rule only. **README**, **CLAUDE.md**, **manual-test-plan**, **planned_features.md** B2 task 2: mark built. `docs/determinism.md` rows.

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
