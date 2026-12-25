# Wave 19: Lenses that hide data by project rules

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned: three new built-in lenses (DevOps, Security, Business) and one server-side filter that hides data by tag from the roles that must not see it. Ready after Wave 26                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Branch**      | `feat/w19-lenses-for-roles`, from `main`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Size**        | M–L. Split point: 19a the filter and its tests (steps 2 to 4), 19b the three lenses (step 5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Release**     | 0.12.0 (with Waves 9, 11, 18, 17)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Depends on**  | [Wave 26](wave-26-review.md) (permissions and project roles: a role's "Cannot see" list, its default lens, the accept step, the Overview lens already removed). Better after [Wave 9](wave-09-characteristics-table.md) so the lenses can show characteristics. [Wave 21a](wave-21-static-export.md) (built earlier) and [Wave 27](wave-27-review.md) read through the same read functions the filter wraps, so this wave only has to put the filter in front of them. **[Wave 13](wave-13-contracts.md) (contracts) is built after this wave**, so it adds its own section to the lenses; do not add a placeholder section for it here |
| **Owner items** | Feature D of [../product-vision.md](../product-vision.md): "Architecture Lenses (Architect, DevOps, other members involved during SDLC)"; lenses hide data by the project's rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

Two things, one idea: what a person sees depends on the project's rules.

1. **Rules hide data.** A role in a project can name tags (and tag-group values) it **cannot see**. The server removes those elements, and everything that belongs only to them, from everything it sends that person: every read, every diff, every export and every BMO prompt. One filter does it, in one place.
2. **Lenses read right for more people.** DevOps, Security and Business become built-in lenses next to Engineer and Architect. A lens stays a view (what is shown by default). It hides nothing by itself and is not access control: the role carries the rule, and each role names its default lens.

People who have the repository can still read every file in it. The hiding applies to what dp serves, exports and sends to BMO. Say so in the Roles tab, in the help card and in the decision entry; do not call it secrecy.

## What exists today [Fact]

- A lens has: `visibleLevels`, `defaultOverlay`, `hiddenTagGroups`, `visibleSections`, `showTechnology`, `showDescriptions`, `builtin` (`src/core/designPerspectivesFile.ts`, `makeLens`). Lenses hide nothing on the server; a viewer can read costs and notes through the API.
- The levels are landscape, context, container, component, code (`LEVELS`, `src/shared/types.ts`). The sections are technology, characteristics, cost, details, notes, tradeoffs, usage, sensitive, code (`SECTIONS`). The overlays are tags, technology, characteristics, cost (`ui/src/colourOverlays.ts`).
- Two built-ins remain after Wave 26: `ENGINEER` and `ARCHITECT` (`BUILTIN_LENSES`). Overview and the viewer default are gone; each role names its default lens (Wave 26).
- The chosen lens is remembered per project in the browser (CAN-02). Lens settings are edited in `ui/src/panels/SettingsDialogs.tsx`.
- BMO's context follows the lens (COD-09); screen parity (COD-11) means BMO gets what the screen shows.
- Wave 26 stores each role's "Cannot see" list in the project's role definitions (`architecture/`, shared through git, accepted on the Permissions page). Until this wave ships, the list is stored and shown but not enforced, and the Roles tab says so.
- Reads go through the route modules in `src/server/routes/` and `readModel.ts`; the person's permissions come from `src/server/auth.ts`. With sign-in off every person has every permission and no role, so nothing is hidden.

## Design

### The filter (19a)

1. **One function in `src/core/`** (for example `visibility.ts`): `visibleTo(rules, model)` returns the model the person may see, and `canSee(rules, id)` answers for one object. Pure, no Node or DOM imports beyond what `src/core/` already uses, tested alone. Every read route, the diff, the export and the BMO pack builder call it; nothing else decides what is hidden.
   Stored BMO conversations (Wave 33: chat answers, and the import files of answered parts) hold text made from the model, so the filter covers reading them too.
2. **Rules by tag first.** A rule is a list of tags and tag-group values (for example `confidential` or `Data class: Restricted`). An element is hidden when it carries any of them. Children of a hidden element are hidden. Widening to fields (for example a cost or a note) is a later step and not built here.
3. **What goes with a hidden element:** its relationships (the line is kept only as a line to "hidden": no name, description, technology, sample or endpoint), its derived edges on higher levels, its flows steps (the step shows as "hidden step"), its positions and layout entries, its notes and decisions that point only at it (comments are not hidden, see item 10), its checklist items, its linked catalog data, its cost and characteristics rows in totals (totals are recomputed from what is visible and say "visible parts only"), search hits, CSV rows and metric rows. A relationship between two visible elements stays. For the metrics the place is ready: `modelMetrics(index, {hidden})` in `src/core/metrics.ts` leaves out a hidden element, everything inside it and every line that ends there, so a visible element's numbers show no trace of it; `hiddenFor` in `src/server/routes/metrics.ts` returns an empty set until this wave fills it, once for the version shown and once for the compared one. The tab "From the code scan" names folders of the code, not elements, so this wave decides who may see it.
4. **Every version.** The filter applies to main, to a draft and to a git version alike (`X-DP-Model`, `X-DP-Compare`), to the change list and ghosts, to the history page, to backtracking and to the code level (a code file mapped only to a hidden component is not listed).
5. **Writes.** A person cannot edit what they cannot see: edit routes answer as if the object did not exist. A change that would reach hidden data (deleting a visible parent that has a hidden child, moving an element into a hidden parent, applying a draft whose result would collide with a hidden name) is refused with a plain message that does not name the hidden object ("this contains parts you cannot see; ask someone who can").
6. **Where the rule comes from.** The role the person holds in the project (Wave 26). The accepted definition is the one the filter uses; a pulled change to a role file waits for acceptance and is shown as waiting. A person with no role has no access at all; sign-in off means no rules, so nothing is hidden.
7. **Export and CLI.** `dp export html --as ROLE` runs the same filter and is **required** when the project has any hiding rule (Wave 21); the report names the role and what it cannot see. `dp context`, `dp bmo run` and `dp export csv`, which write text others read, take `--as ROLE` the same way and refuse to run without it when a hiding rule exists (`dp export csv` today refuses any project with a hiding rule). The browser's "Elements as CSV" follows the filtered state. The other CLI commands read the files directly: whoever runs them has the repository.
8. **BMO.** The pack builder takes the person's rules as an input, so data hidden from a person never enters a prompt, a citation list, an excerpt list or the preview. The preview says "built for <role>: parts you cannot see are left out". A BMO answer is shown only to the person who asked; saving an answer as a note is an edit by that person.
9. **No leak by shape.** Ids of hidden objects never appear in a response (the filter renames nothing; it removes). Counts shown to the person (home page, badges, "needs a look") are counts of what the person can see.
10. **Comments are never hidden (SEC-04, REC-01).** A comment is visible to everyone who can open the project; no role rule hides one. A thread about an element the person cannot see still shows, with its target given as "a hidden element": no name, id, type or position of the element. A person who cannot see the element cannot follow the link to it.
11. **Code search, the code viewer and key code (Wave 5a, COD-06, COD-15).** These read code and the code paths of elements, so the rule covers them: `GET /api/code/search` and `dp find --code` do not name or count a file that only a hidden element maps (and a `scope` that names a hidden element answers as if it did not exist), the code viewer, the tree and the code diagram do not list one, and `GET /api/code/key` and the Key code section do not show a hidden element's pins, hints or checks. `dp check`'s key-code lines and `dp diff`'s Key code cell follow the same rule, and `propose-key-code` does not read a hidden element's code. A test searches for a name that is only in a hidden component's file, as a role with a rule, and finds nothing.
    **Findings (Wave 6, MOD-19).** A finding is hidden when it is about a hidden element, a line with a hidden end or a diagram of one, or when its evidence names one. `computeFindings` (`src/core/findingChecks.ts`) already takes the set: fill `hiddenFor` in `src/server/findingsRun.ts`, the one place the findings run for a request (the Findings page, the overlay, both changes and design reviews) and pass the set where `src/core/homeSummary.ts` and BMO's challenge task (`checkProject` in `src/assistant/runTask.ts`) read findings. A finding about the project names things that are no elements in its evidence (a decision's file, a stored file's name): check that a decision or an attachment of a hidden element is not named there. The acknowledgements of a hidden element go with it. The **Not checked** sentences of the rules (Wave 8, `notRun` in `ProducerResult`) name elements, lines, flows and data in a plain text, and `finish` in `src/core/findings.ts` does not filter them: let an entry say which IDs it names, and use a general sentence when one of them is hidden. Ca and Ce in a rule count every neighbour, hidden ones too (`measureModel` in `src/core/rules/context.ts` gets no set).
    **Design reviews (Wave 31, REC-05).** A row and a follow-up are checklist items that hold copied text: a finding's title or a reference note's title in a row, and the row's text and note in a follow-up until a person edits it. Copied text stays when what it came from is hidden. `review.elements` of a row made from a finding names the elements of its target and of its evidence, so hiding can use it (where the evidence lists only the first elements, so does `elements`); `review.scope` can name a hidden element, and the review is listed under its name. `GET /api/checklist`, `/api/reviews/choices`, `/api/reviews/:id`, `dp checklist` and the export all read rows. A comment made from a row goes into BMO's packs as text a person typed (`typed: true`, `src/assistant/packComments.ts`), although it starts with the row's text, which dp wrote.
    **Characteristics table (Wave 9, MOD-14).** `characteristicsResponse` (`src/core/characteristics.ts`) takes a `hidden` set with each version, and already leaves out what is inside a hidden element and a line with a hidden end. `hiddenFor` in `src/server/routes/characteristics.ts` returns an empty set: fill it, for the version compared with too (each version needs a set of its own; both get the same one now). The titles of the decisions and the text `problem` in the answer can name a hidden part.
11. **A symbol shows who can see a thing (SEC-08).** One small symbol with three states, built here and used wherever a person might wonder: **Anyone** (everyone who can open the project), **Only some** (hidden from at least one role by the project's rules; hovering names who can see it) and **Only you** (kept only for you). It is shown on elements and fields that rules hide, on comment threads (Anyone), and on each data block of the BMO preview (so the person sees which parts are shared with everyone and which are kept back). It has plain words for a screen reader and does not rely on colour. [Wave 26](wave-26-review.md)'s Permissions page uses the same symbol.

### The lenses (19b)

| Lens         | For                                                                                  | Levels                                   | Sections                                                                 | Overlay                                                                                  | Technology |
| ------------ | ------------------------------------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ---------- |
| **DevOps**   | The people who build, ship and run it: what runs, on what, and how the parts connect | context, container, component            | technology, characteristics, details, notes, usage, sensitive, code      | technology                                                                               | shown      |
| **Security** | The people who look for weak points: who reaches what, what is sensitive             | landscape, context, container, component | technology, characteristics, details, notes, tradeoffs, usage, sensitive | characteristics, on the Security characteristic when the project has one, otherwise tags | shown      |
| **Business** | Product owners and stakeholders who care about value, cost and why                   | landscape, context                       | characteristics, cost, details, notes, tradeoffs                         | cost                                                                                     | hidden     |

- There is no `work` section or overlay (linked work is not in 1.0.0).
- **Why these:** DevOps needs containers, technology, endpoints and code paths but not cost or trade-offs. Security needs sensitive data and usage, not cost or code. Business takes the big-picture reader: the big picture with cost, characteristics and the reasons, not technology or code.
- **Built-in, not stored.** Like the others, built-ins are code, so old models get them with no migration. A team can copy one into its own lens and edit it. Five lenses ship: Engineer, Architect, DevOps, Security, Business.
- **A browser that remembered a lens that no longer exists** falls back to the person's role default (Wave 26).
- **The picker** lists all five. A person can pick any lens: a lens is a view, not a permission. The role's default lens is only where they start.
- **Help card** gets a short table of what each lens shows, and one plain paragraph on what hiding does and does not do.
- **Open for the owner:** the lens settings are a starting point; changing one is a one-line change.

## Determinism

| Output                                                      | Class    |
| ----------------------------------------------------------- | -------- |
| The filter's result, lens settings and what a lens shows    | computed |
| Nothing here uses BMO (BMO receives only the filtered pack) | —        |

## Stop and ask if

- A read path exists that cannot go through the filter without a large rewrite. Say which; do not ship with a known unfiltered read.
- A total or count shown to a person would reveal that something is hidden (for example a total that does not add up). Decide the wording with the owner.
- The "hidden" placeholder for a relationship is found to reveal too much (for example the number of hidden neighbours). The fallback is to drop such lines entirely; ask first.
- An overlay a lens names does not exist (use `null` and say so).

## Steps and agents

| #   | Step                                                                                                                        | Agent · model            | Files                                                                                                                                            | Done when                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor: list every read path (routes, CLI, export, BMO packs, diff, history, search, CSV)                                | Explore · Haiku          | `src/server/routes/*.ts`, `src/assistant/`, `src/core/` readers                                                                                  | A list of read paths, each marked "filtered here" or "needs wiring"                                                                      |
| 2   | The filter and its rules                                                                                                    | general-purpose · Opus   | `src/core/visibility.ts` (new), `src/core/modelUnits.ts`, `src/shared/types.ts`                                                                  | Pure function, unit-tested alone, covers children, relationships, flows, derived edges, notes, decisions; comments are left alone        |
| 3   | Wire every read path and the write refusals                                                                                 | general-purpose · Opus   | `src/server/routes/*.ts`, `src/server/routeContext.ts`, `src/server/auth.ts`, `src/assistant/` (pack builder, preview), `src/core/cliReports.ts` | No read path skips the filter; a registry test fails when a new read route does not declare how it is filtered                           |
| 4   | Roles tab: say what is enforced; the "built for" line in the BMO preview; `--as` on `dp context`, `dp bmo run`, `dp export` | general-purpose · Sonnet | `ui/src/` (Permissions page text, `BmoSheet.tsx`), `src/cli.ts`                                                                                  | Plain words; the Roles tab no longer says "not enforced"; the visibility symbol (item 11) is a shared component                          |
| 5   | Three lenses, picker, help table                                                                                            | general-purpose · Sonnet | `src/core/designPerspectivesFile.ts`, `ui/src/hooks/useLens.ts`, `ui/src/common/HelpCard.tsx`, settings dialog                                   | Five lenses listed; no stored data                                                                                                       |
| 6   | Tests (not the authors of 2 to 5)                                                                                           | general-purpose · Sonnet | `tests/unit/visibility*.test.ts`, `tests/unit/lenses*.test.ts`, `tests/browser/hiding.spec.ts`                                                   | As listed below                                                                                                                          |
| 7   | Demo                                                                                                                        | general-purpose · Haiku  | `scripts/make-demo.ts`, `demo/`                                                                                                                  | One demo role has a "Cannot see" rule on a demo tag; the tour shows the same diagram as two people. `npm run make-demo` output committed |
| 8   | Docs                                                                                                                        | general-purpose · Haiku  | decisions.md, the review file (notes for the release entry, not the CHANGELOG), CLAUDE.md, README, `docs/CONTRIBUTING.md` security model         | Docs updated                                                                                                                             |
| 9   | Review                                                                                                                      | main session             | —                                                                                                                                                | `/code-review` (high) and `/security-review` findings fixed                                                                              |

## Required in this wave

- **Routes.** No new route. Every existing read route calls the filter; the registry test lists each route with how it is filtered.
- **Permissions.** Reading needs `open`. The rule comes from the person's role in the project (Wave 26). No new permission.
- **Hub and read-only.** Per-project rules. Read-only mode (`open` and `bmo.run` only) keeps the filter. The hub's home page counts only what the person can see in each project.
- **Findings (Wave 6).** `GET /api/findings` and the two POST routes pass the person's set (item 11).
- **Notices (Wave 34).** `projectNotices` (`src/core/notices.ts`) takes a `hidden` set that is empty until this wave. `GET /api/notices` and `GET /api/home/notices` must pass the person's set, per project on the home route. Three gaps found by the Wave 34 security review must close with it:
  - a target that exists only in a draft is named from that draft's model with no hidden check: check it against the draft's own index and hidden set;
  - a decision is skipped only when an ID in `affects` is itself hidden: resolve relationship IDs to their two ends, or better, reuse this wave's decision filter, so notices and `/api/state` agree;
  - `hidden` must already hold every descendant of a hidden element, and a thread about a flow is never treated as hidden today.
- **Model data.** The hiding rule lives in the project's role definitions (Wave 26), not in the model or the lens. The lenses are built-ins: no stored data.
- **Static export.** `--as ROLE` runs the same filter, required when any hiding rule exists (Wave 21).
- **Security model.** A new section of `docs/CONTRIBUTING.md`: what hiding covers, that people with the repository read every file, and that the filter is the one place to change.
- **Demo.** As step 7.

## Tests

- Unit, the filter alone: an element with a hidden tag is gone; its children are gone; a line between two visible elements stays; a line to a hidden element becomes "hidden" with no text; derived edges at higher levels follow.
- A hidden element's id, name, description and tags appear in **no** response: state, diagrams, panels, search, CSV (Wave 27), flows, decisions, checklist, history, diff, change list, backtracking, catalog usage, home summary. A test walks every GET route from the route table and checks this for a role with a rule.
- The static export `--as ROLE` has no trace of the hidden element; without `--as` and with a rule present, the command refuses.
- The BMO preview and the prompt hold no hidden data and say "built for <role>"; the same for `dp context --as`.
- Totals and counts are recomputed from what is visible.
- Comments: a thread about a hidden element is returned to a person who cannot see the element, with its target shown as "a hidden element" and no name, id, type or position; no role rule removes a comment.
- The visibility symbol shows the right state (Anyone, Only some, Only you) on a hidden-by-rule element, a comment thread and a BMO preview data block; the hover names who can see it; a screen reader gets the same words.
- Writes: editing a hidden element answers as if it did not exist; deleting a visible parent with a hidden child is refused with a message that names nothing hidden.
- Drafts and git versions are filtered like main.
- A pulled change to a role file does not change what is hidden until it is accepted (Wave 26's accept step); after acceptance the filter follows it.
- Sign-in off: nothing is hidden. A person with no role: no access.
- Lenses: `BUILTIN_LENSES` holds five lenses with unique ids; each passes `makeLens`; a sidecar written before this wave loads and shows the new lenses; each lens shows only what the table says and every hidden section is reachable by changing the lens.
- Browser: sign in as two people with different rules and open the same diagram; switch to each lens; the panel sections and overlay match.

## Docs

- **Decision entries:** add SEC-08 (the visibility symbol), edit REC-01 (comments are visible to anyone) and edit MOD-13 (five built-in lenses, a role names its default lens, a lens is a view) and SEC-04 (a role's "Cannot see" list is enforced by the server, by tag; people with the repository read every file). Edit the entries; do not add "now" lines. State the current rule only.
- **CLAUDE.md:** `src/core/visibility.ts` and the rule that every new read route declares how it is filtered. **README** (lenses and hiding), **the review file** (not the CHANGELOG, which the release change writes), the help card.
- **planned_features.md:** mark the lens presets built; hiding by field stays a later step; Compliance and QA lenses stay ideas.

## Out of scope

- Hiding by field (a cost, a note, a single property). The rule format is by tag; fields come later.
- Compliance and QA lenses.
- Per-diagram hiding of elements (it works against computed diagrams; planned feature).
- Making the files themselves unreadable: anyone with the repository reads them.
- A per-user default lens stored on the server (the role names the default).

## Start prompt

```
Run Wave 19 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-19-lenses-for-roles.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
