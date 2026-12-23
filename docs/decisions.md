# Decisions

The settled product decisions of designPerspectives (dp) and the reason for each, grouped by topic and subtopic. Read the entries of a topic before you change a design choice there.

**Entry format**

```
# [Code] - [Code Title]            (a topic)
## [SubTopic Title]
### [Code] - [XX] - [Decision Title]
- Decision: 1 or 2 lines: what was decided.
- Why: 1 line: the product reason.
- Technical Notes: what someone changing the code must know so the decision is not broken (the key module, rule or limit), and any technical trade-off that matters for future development.
- Non-Technical Notes: what the decision means for people who use dp, and any trade-off they should know about (limits, extra steps, what they give up).
```

A trade-off is written only when it is worth knowing for developing or using dp, in whichever Notes part fits; a Notes part with nothing worth saying is left out. "Not built:" marks a part that is decided but not built yet; each such part is also listed under "Decided, not built" below.

**Rules**

- Every decision is reviewed and confirmed by a person before it is written here.
- Only settled decisions are recorded here. Planned work is in [planned_features.md](planned_features.md) and the wave plans; open questions are in [open_questions.md](open_questions.md).
- When a decision changes or grows, edit its entry so that it states the current decision. Do not add a second entry that amends the first.
- Before a change, check it against the other entries and against the code. If it contradicts another entry, change that entry in the same commit.
- A decision is named by its code and number, for example `PRO-11`; other files cite it that way. A number is never given to a different decision, so a gap is a decision that was removed.
- A new decision goes at the end of its subtopic, or in a new subtopic, with the next free number of its topic.
- Decisions about building dp itself (tools, CI, the release steps, the repository layout, the wave plans) are not here: they are in [CONTRIBUTING.md](CONTRIBUTING.md), `.claude/CLAUDE.md` and [waves/README.md](waves/README.md).

| Code | Topic                             | Subtopic                | Entries                                |
| ---- | --------------------------------- | ----------------------- | -------------------------------------- |
| PRO  | Project, releases and sharing     | Licence and people      | PRO-01                                 |
|      |                                   | Research                | PRO-09                                 |
|      |                                   | Releases                | PRO-11                                 |
|      |                                   | Sharing                 | PRO-18, PRO-24                         |
| STK  | Stack, files and repo layout      | Stack and delivery      | STK-01                                 |
|      |                                   | Model file format       | STK-04                                 |
| MOD  | Model and diagrams                | Model structure         | MOD-02, MOD-05, MOD-16, MOD-17, MOD-18 |
|      |                                   | Diagram content         | MOD-08, MOD-09, MOD-10                 |
|      |                                   | Lenses                  | MOD-12, MOD-13                         |
|      |                                   | Colour and overlays     | MOD-14, MOD-15                         |
| CAN  | Canvas, editing and layout        | Editing behaviour       | CAN-01, CAN-02, CAN-04                 |
|      |                                   | Lines and layout        | CAN-05, CAN-06                         |
|      |                                   | UI state and awareness  | CAN-09, CAN-10, CAN-11, CAN-12         |
| DRF  | Drafts, compare and history       | Drafts                  | DRF-01, DRF-02, DRF-03                 |
|      |                                   | Version selection       | DRF-04, DRF-05                         |
|      |                                   | History                 | DRF-06, DRF-07                         |
| SEC  | Security, sign-in and permissions | Server protection       | SEC-01, SEC-02, SEC-03                 |
|      |                                   | Sign-in and permissions | SEC-04, SEC-05, SEC-08                 |
|      |                                   | Secrets                 | SEC-06, SEC-07                         |
| REC  | Collaboration and records         | Comments                | REC-01                                 |
|      |                                   | Notes                   | REC-02, REC-03                         |
|      |                                   | Decision records        | REC-04                                 |
|      |                                   | Checklist               | REC-05                                 |
|      |                                   | Reference notes         | REC-06                                 |
|      |                                   | Attachments             | REC-07 (16b not built, see below)     |
| HUB  | Hub, home and catalog             | Projects                | HUB-01                                 |
|      |                                   | Home and hub            | HUB-03, HUB-04, HUB-05                 |
|      |                                   | Shared catalog          | HUB-06, HUB-07                         |
| COD  | Code import, code reading and BMO | Import                  | COD-02, COD-03                         |
|      |                                   | Code reading            | COD-04, COD-05, COD-06, COD-12, COD-15 |
|      |                                   | BMO                     | COD-08, COD-09, COD-10, COD-11, COD-13, COD-14, COD-16 |
| RUN  | Runtime and System Testing        | Sample data             | RUN-01, RUN-02                         |
|      |                                   | System Testing          | RUN-03, RUN-06, RUN-07                 |

**Decided, not built**

| Entry          | What is not built                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PRO-18         | The static export as a single file (Wave 21b); the hiding filter and `--as ROLE` (Wave 19); `--with` for attachments, code, import review and BMO runs (refused until their waves)                                                                                                                                                                                                                               |
| MOD-16         | Warnings per C4 level for empty fields in `dp check` and the checklist rules (Wave 8)                                                                                                                                                                                                                                                                                                                           |
| MOD-13         | The Business, Security and DevOps lenses (Wave 19) |
| MOD-14         | Ratings in steps of 0.25, with an error for any other value (before the waves); whole-star clicks with a number field for quarters (Wave 9)                                                                                                                                                                                                                                                                     |
| CAN-04         | Box colours in the multi-selection panel, as one undo step (before the waves)                                                                                                                                                                                                                                                                                                                                   |
| CAN-11         | One shared guard that warns before unsaved work is lost (before the waves)                                                                                                                                                                                                                                                                                                                                      |
| DRF-01         | Rebase, a merge editor, and an undo of an apply that brings the draft back (Wave 18)                                                                                                                                                                                                                                                                                                                            |
| DRF-07         | Commit and its message (Wave 17a); a repository per project and a code folder per hub project (Wave 17b); push (Wave 17c)                                                                                                                                                                                                                                                                                       |
| SEC-04         | Hiding by tag on the server (Wave 19) |
| SEC-06         | Test connection for git credentials (Wave 17c)                                                                                                                                                                                                                                                                                                                                                                   |
| SEC-08         | The visibility symbol (Wave 19, with the hiding rules; the People and permissions page shows it from then on)                                                                                                                                                                                                                                                                                                                           |
| REC-05         | The rules in `dp check` and `dp checklist` (Wave 8); the "Design review" list and Review page (Wave 31)                                                                                                                                                                                                                                                                                                         |
| REC-07         | The files themselves in the static export, `--with attachments` (Wave 21b) |
| HUB-01         | The "How do you want to start?" step (Wave 15)                                                                                                                                                                                                                                                                                                                                                                  |
| COD-02         | The guided interview with a "no LLM" / "needs an LLM" badge per step, the folder skip list, the layered-folder question, cost in money; the readiness wording (no minutes, BMO size only with an LLM, no "100%"); BMO proposing component-to-file links (Wave 15)                                                                                                                                               |
| COD-03         | The accept wording in the review (Wave 15) |
| COD-15         | A finding for a pin that stops matching (Wave 6); BMO proposing component-to-file links (Wave 15) |
| COD-12         | Coupling metrics, the Metrics page and the brownfield view (Wave 7)                                                                                                                                                                                                                                                                                                                                             |
| COD-13         | Rounds (Wave 20); digests (Wave 22)                                                                                                                                                                                                                                                                                                                                                                             |
| RUN-06         | The new limits, the optional metadata log, who paused or changed a call, "Send this call to BMO" ([Wave 29](waves/wave-29-system-testing-basic.md))                                                                                                                                                                                                                                                             |

---

# PRO - Project, releases and sharing

## Licence and people

### PRO - 01 - Licence, people and the LLM

- Decision: dp is open source under the MIT licence. Many people can work on each project, and their changes are shared through git commits. An LLM is a core part of dp and BMO is on by default: dp keeps working without an LLM, and a feature that needs one says so when it is used.
- Why: the project is open source for all types of users.
- Technical Notes:
  - Not every feature uses an LLM; the ones that do are labelled (COD-10). Nothing is sent without a connected LLM and a previewed prompt (COD-08). There is no real-time co-editing: the last write wins, and others see a change when their window regains focus (CAN-09).
- Non-Technical Notes:
  - Hosted accounts and working together online are planned after 1.0.0 ([planned_features.md](planned_features.md) A6).

## Research

### PRO - 09 - Features draw on research into other products and are described in dp's own terms

- Decision: dp's features are informed by research into other products and practices in the field. The repository, commit messages and pull requests describe each idea on its own merits and do not name or compare other products.
- Why: dp should give architects what already works elsewhere, and its documents should explain dp, not other products.
- Non-Technical Notes:
  - A feature's reasoning must stand on its own, because its sources are not cited in the repository.

## Releases

### PRO - 11 - Releases follow SemVer, and the changelog lists only what is built and tested

- Decision: releases are numbered X.Y.Z under Semantic Versioning, and `docs/CHANGELOG.md` lists only what is built, tested and working.
- Why: people can trust the changelog and read meaning into a version number.
- Technical Notes:
  - The changelog has no "Unreleased" section and never lists planned work. Its format and the numbering rules are in [CONTRIBUTING.md](CONTRIBUTING.md#changelog-standard).
  - Before 1.0.0, the release names in the wave plan ([waves/README.md](waves/README.md), "Releases") are the version numbers, even where the rule "a group that adds features raises X" would give another: 0.6.1 adds features and keeps its planned name, so the later names stay as planned.

## Sharing

### PRO - 18 - A static HTML export shares one project without a server

- Decision: `dp export html` writes a read-only snapshot of one project that opens in a browser with no server: a folder (for a web host, or opened from disk). The snapshot is one version of the project: the model on disk, or a git commit (`--model ref:<git ref>`). A draft is never exported. Nothing is written until the person has seen a report of what the export holds; the folder is written only with `--yes`. A secret-looking value refuses the export unless the person names each such field with `--allow-secret-looking`. While any role of the project has a hiding rule, the export is refused, because hiding is not enforced yet; once it is (Wave 19), `--as ROLE` makes the export as that role. A single-file form is planned (Wave 21b).
- Why: people who cannot run dp must still be able to see a model. An export carries what the model holds, so the person sees what leaves before it does, a secret is not published by accident, and a hiding rule is not bypassed.
- Technical Notes:
  - The snapshot is built by the real app: the chosen version is copied into a temporary project, the `--without` choices are applied to that copy, and the app answers every read in process. The page is the same UI, in export mode it answers every read from the snapshot and sends nothing; any change is refused without a request. Write controls, BMO, System Testing, Import, drafts and versions, and the hub pages are left out. The page comes from a second UI build target (classic scripts, relative paths), so the folder opens from disk.
  - In by default, each removable with `--without`: notes, decisions, comments, costs (cost lines; the sidecar's cost bands stay), links, owners, addresses (run and UI addresses), local-paths, library, keycode, findings, contracts. Names whose data does not exist yet change nothing, and the report says so. Out by default: attachments, code files, import review and BMO runs (`--with` for them is refused with "not available yet" for now); the checklist is out by default and `--with checklist` adds it. Never exported: `.dp/`, credentials, users and role assignments, drafts, sign-in data.
  - `--out DIR` must be a new or empty folder, or an earlier export (replaced whole). A subfolder of the project (for example `./public`) is allowed. It may not be `architecture/` or `.dp/`, the project or code folder itself, or a parent of either. A link is refused. The folder is written whole into a sibling temporary folder and then swapped in.
  - The date the page shows is `--date YYYY-MM-DD`; without it, the commit date for `ref:`, and none for `main` (the page treats today as `0000-01-01`, so no decision shows as overdue). The clock is never read, so the same input gives the same bytes.
  - The report lists counts, what commonly should not leave the team (comment authors, cost lines, sensitive-data markers, run addresses, links, owners with an e-mail-like value), who it is for, what was left out, the secret findings (naming the field, never the value), the files, their size and a content hash.
  - Reference notes (the library, REC-06) are in read-only, each loaded when it is opened; hub-wide notes are not exported. A `local:` link of an exported decision keeps its stored path text (`--without local-paths` keeps only the file name); the path guard lets through only those stored targets, at that one place, and any other path is still refused.
  - Built (Wave 21a): the folder, the snapshot, the report, the refusals and the second build target. Not built: the single file (Wave 21b); the hiding filter and `--as ROLE` (Wave 19); `--with` for attachments, code, import review and BMO runs.
- Non-Technical Notes:
  - Comments, costs, owners and local paths are in by default, so read the report before publishing. The page holds one project in one version, and says so in its banner (project, commit when there is one, date when given, role when given). A whole-hub export is a planned feature ([planned_features.md](planned_features.md) A9).


### PRO - 24 - The elements of a model can be taken as a CSV file

- Decision: `dp export csv [PATH] [--model main|ref:<ref>] [--out FILE]` and "Elements as CSV" in the Download menu give one row per element. The command writes the text to standard output, or to `--out`; the button saves `elements.csv`. Both give the same text. Elements only: relationships are not in the file.
- Why: people want the model's objects in a spreadsheet to sort, filter and share with people who do not use dp.
- Technical Notes:
  - Both go through `src/shared/elementsCsv.ts` and the shared writer `src/shared/csv.ts` (quoting and the formula rule, MOD-17). The command's logic is `src/core/exportCsv.ts`.
  - The columns are ID, Name, Type, Parent ID, Parent, Technology, Owner, Owner inherited from, then one "Tag: <group>" column per tag group. Rows are in the model's order, parents before children. The Owner column holds the shown owner (MOD-18), and "Owner inherited from" holds the ancestor's ID when it is inherited. There is one column per group because the formula rule puts an apostrophe after a `;` inside a cell, which would change a tag list.
  - A byte order mark is written only to a file (`--out`, the button), not to standard output. The output is byte-stable. A draft is never exported. Exit codes are 0, 1 and 2, as for `dp export html`.
  - A project with any hiding rule is refused, as `dp export html` refuses, because the person's choice can be overruled until Wave 19 adds `--as`.
  - The browser builds the file from the version shown (`/api/state`), so a later hiding filter applies to it. No route is added.
- Non-Technical Notes:
  - A spreadsheet shows a cell that starts with `=` as text. There is no way to read a CSV back into the model.


# STK - Stack, files and repo layout

## Stack and delivery

### STK - 01 - Local web app started by one command

- Decision: dp is a local web app. One command starts a server that reads and writes the model files in a folder and serves the UI to the browser. There is no hosted service; sign-in is optional (see SEC-04).
- Why: it is the simplest way to get a usable tool without installers or accounts.
- Non-Technical Notes:
  - dp runs from a terminal; there is no installable desktop app. dp supports macOS and Linux only; Windows is not supported.
- Technical Notes:
  - dp is installed from the package file (`.tgz`) attached to each GitHub release: `npm install -g <its link>`. It is not on the npm registry. A global install from the git URL fails on npm 10: npm passes its global setting to the step that prepares the clone, which then installs the package itself instead of its development tools, and the build stops at `tsc: command not found` (reproduced with `npm_config_global=true npm install` in a clone, 2026-12-16).
  - The npm package holds `dist/` without sourcemaps (`src/tsconfig.json`): the maps point at `src/`, which the package does not ship, so they could not show the TypeScript source and only added about 100 files. A stack trace points at the compiled JavaScript, which `tsc` leaves readable. The package check (`scripts/check-package.ts`) refuses `.map` files.

## Model file format

### STK - 04 - The model file is a Structurizr workspace plus a sidecar, and its format is kept stable

- Decision: `architecture/workspace.json` is a Structurizr workspace; `architecture/designperspectives.json` (the sidecar) holds what Structurizr has no field for; per-object extras are `dp.*` properties inside the workspace. Deployment nodes in a workspace are kept whole so the file round-trips. Workspace and sidecar files written since 0.6.0 keep opening; dp's own files (comments, checklist, decision records, role files) keep opening from the 1.0.0 release candidate on.
- Why: Structurizr's format is open, plain JSON and widely understood, so dp adds no new C4 format, and people must be able to trust that a model they wrote still opens.
- Technical Notes:
  - The sidecar holds tag groups, lenses, the characteristics list, cost settings, styles and layouts. Structurizr's numeric ids are replaced by readable slugs; unknown fields are kept, and so are unknown section names in a lens's list of sections (for example `work`, from the removed linked work): they stay in the file in their order, and dp ignores them and never shows them.
  - Two sidecar keys are additive and kept by an older dp: a tag group's `description` (at most 200 characters, written only when not empty) and a layout's `lineTechnology` (written only as `false`).
  - Fixtures of files written by 0.6.0 (`tests/fixtures/compat/`) are opened, checked, saved with no change (same bytes) and edited by a test; a later release adds its own folder.
  - The Structurizr DSL is not the stored format: canvas edits would have to be written back into DSL text.
- Non-Technical Notes:
  - A model is one workspace file in 1.0.0, so two branches that change the same or neighbouring lines of it can conflict in git; drafts merge by object (DRF-01).
  - Opening dp's files in Structurizr's own tools is checked once before 1.0.0, and the README states what that check found.

# MOD - Model and diagrams

## Model structure

### MOD - 02 - Shared resources are modelled as their own container or system

- Decision: a shared resource (a library or a service) is its own container or software system, and each user has a relationship to it. An element has exactly one parent. A shared resource shows a "Used by N" badge on the canvas when three or more software elements use it, and the element's panel lists them. The badge is drawn by dp and not stored.
- Why: it is standard Structurizr and keeps names unique per scope and cost roll-ups simple; the badge shows where a shared resource is used without a second parent.
- Technical Notes:
  - A second parent kept in `dp.*` data would break the one-parent rule that `modelEdits.ts` and the diagram computation rely on.
  - The users of an element (`usedByIndex`, `src/shared/usedBy.ts`) are the distinct sources of lines into it or anything inside it, from outside it. People are not counted, and neither is a line between an element and its own ancestor. The badge appears at three users (the owner's choice, 2026-12-20: two or more software users would mark 14 of the 56 demo elements, and two or more lines of any kind 18). It sits under the lens's Usage section, so the lens format does not change, and the element panel lists the users at the top of Incoming, each linking to the element. In the demo, three elements have it: Mainframe Banking System (6), E-mail System (3) and Monitoring Platform (3).
- Non-Technical Notes:
  - A shared library shows as a box outside the apps that use it, not inside each of them.

### MOD - 05 - Elements can change parent; drafts treat a move as a change to the element

- Decision: a container can move to another software system and a component to another container, keeping its id, children and relationships; in a draft a move is one change to the element.
- Why: a box in the wrong parent should be moved, not deleted and added again, which loses its id and relationships.
- Technical Notes:
  - `POST /api/elements/:id/move`. Refused when the name is taken in the new parent or a relationship would join an element and its own parent. Apply reports a conflict if main moved, changed or removed the element, or removed the new parent. Compare shows the element changed in its new place with a ghost at the old one.
  - People and software systems are top-level in C4 and cannot move.
- Non-Technical Notes:
  - A move and any other change to the same element on the other side conflict, even when they do not overlap.

### MOD - 16 - Adding an object needs only its structure; empty fields are warnings by C4 level

- Decision: adding an object needs only its structure: a kind, a parent of the right kind, and two ends for a relationship. A field its C4 level expects but that is empty is a warning in `dp check` and in the checklist rules, never a refusal; "TBD" counts as filled in. Not built ([Wave 8](waves/wave-08-rules-and-presets.md)).
- Why: sketching must stay quick, and a model should still show where it is incomplete at the level where it matters.
- Technical Notes:
  - Warned when empty: a person or software system without a description; a container or component without technology or description; a relationship without a verb-phrase description (the default "Uses" counts as empty), and a relationship between containers or components without technology. Landscape and context lines need no technology.
  - `createElement` and `createRelationship` in `modelEdits.ts` already ask only for the structure; today only some checklist rules report missing descriptions and technology.
- Non-Technical Notes:
  - Warnings can be ignored; the add dialog stays one field.

### MOD - 17 - Data access letters, people as roles, conditions on lines, variant flows

- Decision: data access on a line is a set of letters: C (creates), R (reads), U (updates) and D (deletes). There is no W. The C4 people of the model are the roles: the Data access page (`p=access`) shows, for each person and each container, the letters on its own lines and, greyed, the letters it "can reach" by following lines. These are the people of the model, not dp's own sign-in roles (SEC-04). A line can carry one optional condition: a flag, a value and a free text, shown as a chip on the line. An experiment or a conditional path is one flow per variant, the variants grouped by a name and shown as tabs.
- Why: C, R, U and D say what each part of the system does with data, and the matrix shows who can reach it, without a second data model. Conditions and variants stay valid Structurizr: a condition is a property of a line, and a variant is an ordinary dynamic view.
- Technical Notes:
  - The stored form is `dp.data.access`: `{"asset","mode","ops"}` in that key order, with `ops` the letters in the order C R U D. `mode` is derived: `write` if any of C, U or D is present, else `read`, so an older dp keeps the meaning.
  - An entry with no `ops` is an old entry, and stays as it is. An old `write` reads as C, U and D with the marker "legacy write, not yet narrowed"; an old `read` reads as R. `accessOf` in `src/core/modelEdits.ts` is the one read, used by the summary, the catalog and BMO.
  - `cleanAccess` keeps every row whose meaning did not change as its stored object, so an edit of one row does not rewrite its siblings. When nothing changes, the property is not written. A row with bad letters, no asset or another mode is kept and reported by `validate.ts`, so `dp check` exits 1 and other edits stay possible.
  - Limits: a line holds at most 200 data access entries, and an entry names data of at most 200 characters, the length `cleanData` keeps of an element's data name (`DATA_ACCESS_MAX` and `DATA_NAME_MAX` in `src/shared/types.ts`). An edit is refused (422) only for what it adds past a limit. A stored value past one (a hand edit) is still read and `validate.ts` reports it; an edit that adds nothing, or that removes entries one at a time, is taken.
  - Reach (`src/shared/dataAccess.ts`): an access entry belongs to the end of its line that does not hold the data. A breadth-first walk from a person, or from a container with its components, follows stored lines source to destination. Entering a container or a component adds what is inside it; entering a software system adds only the system; a path never passes through a person; a visited set stops cycles; a path is at most 6 lines, the line with the letters included.
  - `dp check` (`src/core/cliReports.ts`, main model only) has three warnings: sensitive data that a person can delete (one per data item, naming the first five people in name order, each with their own line or the path, then "and N more"); data nobody creates (not for a legacy write, an external holder or a linked catalog copy); access to data that neither end lists (not for a linked catalog copy). The first check walks from the people only, within 10,000,000 steps (`ACCESS_CHECK_STEPS` in `src/shared/dataAccess.ts`). Past that budget it is skipped, and one warning says so with the counts of people, elements and lines, so `dp check` on a large model finishes in time. It is a warning, not an info line, so the home page counts it and `dp check --strict` fails: a skipped check must not read as a clean one. The trade-off is that such a model gets no warning about who can delete sensitive data; the Data access page, which is not limited this way and still shows every letter, is where to look.
  - The matrix CSV (`src/shared/csv.ts`) is RFC 4180 with CRLF line ends, in long form. A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return, after any spaces or no-break spaces, gets a leading apostrophe. Inside a text cell, an `=`, `+`, `-` or `@` after a semicolon, a tab or a line break (and any spaces) gets an apostrophe before it, because a spreadsheet that splits on semicolons or tabs starts a cell there and does not read the quotes. Before these rules, the C0 control characters other than tab, LF and CR, and DEL, are removed from a text cell (a spreadsheet may drop a NUL on import, which would hide a formula start from the rules). A number is written as it is. Waves 7 and 27 use the same writer.
  - `dp.condition` is `{flag, value, text}`: a value needs a flag, at least one part is needed, and the limits are 60, 60 and 200 characters, one line each (`src/shared/conditions.ts`, `src/core/modelEdits.ts`). The chip is cut to 28 characters.
  - The Show lines filter is view state (`useLensState`), not saved in the model or in the sidecar.
  - `dp.variant` (a label, 40 characters at most) and `dp.variantOf` (a group name, 80 at most) are set together. A label is used once in a group, case ignored. `makeVariant` in `src/core/flows.ts` copies the steps, step data, description, positions and layout entry in one edit; it does not copy sticky notes, attachments, notes or comments. The route is `POST /api/flows/:key/variants`, permission `edit` (`draft.edit` in a draft). Renumbering keeps the variant properties.
- Non-Technical Notes:
  - A line with an old `write` shows C, U and D until someone chooses its letters (**Keep C, U and D** confirms them, and the Data section narrows them). An older dp reads only read or write, and when it edits that line's access it drops the letters.
  - "Can reach" says what the path allows, not what a role is allowed to do. A line to a whole software system counts only that system's own lines; draw the line to a container to see further.
  - A condition is a note for people. dp does not evaluate it, and it does not decide which path runs.
  - A variant is a separate flow, so a branch inside one flow is not supported. Policy letters ("allowed") and canary or blue/green splits are not decided; see [planned_features.md](planned_features.md).

### MOD - 18 - An element with no owner of its own shows its nearest ancestor's owner

- Decision: an element with no owner of its own shows the owner of its nearest ancestor that has one. This shown owner is computed and never stored.
- Why: owners are usually set on a system or a container, and their parts belong to the same team.
- Technical Notes:
  - `shownOwner` in `src/shared/owner.ts` (pure, shared by the page, the export and the CSV) takes the element's own trimmed owner, else the nearest ancestor's, along the parents.
  - The panel shows it as the Owner field's placeholder, with "Inherited from <ancestor>" as a link.
  - The stored owner (`ElementSummary.owner`, `dp.owner`) does not change. The diff, backtracking, BMO packs, the export report, multi-select and `--without owners` read the stored owner. The BMO evaluation expects "owner not recorded" for an element without one.
  - The elements CSV (PRO-24) holds the shown owner, with the ancestor's ID in its own column.
- Non-Technical Notes:
  - Changing a parent's owner changes the shown owner of every part without its own. An owner typed on a part always wins.
  - BMO is told only the stored owner.

## Diagram content

### MOD - 08 - Diagram content is computed from the model

- Decision: each diagram shows everything at its level, like `include *`. Lower-level relationships show on higher-level diagrams as dashed derived lines that are not written to the file.
- Why: a rename shows everywhere and relationships are not duplicated in the file.
- Technical Notes:
  - Positions are stored at twice the UI size, in Structurizr units.
  - "Appears in": the element and relationship panels list the diagrams that show the object. The list is computed in the browser by `appearsInIndex` (`src/shared/appearsIn.ts`), which mirrors `diagrams.ts`, so it also works in the static export. A test checks it against `compute()` for every diagram. Flows and connector diagrams are listed and code diagrams are not. A level the lens hides is left out, with a count.
- Non-Technical Notes:
  - An element cannot be hidden from one diagram. Structurizr's own views show only explicit relationships.

### MOD - 09 - A diagram's cost is the cost of what it is about

- Decision: a context, container or component diagram shows the monthly cost of its scope. Boxes drawn around it that carry a cost are added in a second row, "Outside this system" or "Outside this container".
- Why: adding up every box would count a neighbouring system as part of the system's own cost.
- Technical Notes:
  - The landscape has no scope and adds the boxes it shows. The Cost overlay uses the same figures (`ui/src/diagramCost.ts`).
- Non-Technical Notes:
  - The scope figure includes objects the diagram does not draw (for example containers hidden by a lens), so it is not always the sum of the boxes seen.

### MOD - 10 - Only a missing diagram opens the landscape

- Decision: only a "not found" (404) answer means a diagram is gone: the landscape takes its place in the browser history, replacing the entry, with a short notice. Any other failure shows an error and leaves the view as it is.
- Why: Back must not return to a missing diagram and be sent forward again.
- Non-Technical Notes:
  - Back cannot reach a deleted diagram, even after an undo brings it back (the sidebar still opens it). After a failure other than 404 the screen can show the earlier diagram under the new address until the next load works.

## Lenses

### MOD - 12 - The active lens is remembered per project in the browser

- Decision: the active lens is kept in the browser (localStorage; the key includes the project folder and, with sign-in, the person), not in the project files. Lens definitions stay in the sidecar.
- Why: switching lenses must not create git changes.
- Technical Notes:
  - The resolved default is saved on first load, so it does not change when the model gains containers.
- Non-Technical Notes:
  - The lens does not follow a person to another browser, and the same person can have different lenses in different projects.

### MOD - 13 - Built-in lenses; each role names its default lens

- Decision: a lens is a named set of defaults for one audience: levels, sections, overlay, and whether technology and descriptions show. Engineer (container, component and code levels) and Architect (all levels and sections) are built in; people add their own lenses. With sign-in on, the default lens is the one the person's role names (presets: Architect and Viewer start on Architect, Engineer on Engineer); with sign-in off it is Architect while the model has no containers, otherwise Engineer.
- Why: a model with no containers has nothing below the landscape for Engineer to show, and the people who share a role usually start from the same view.
- Technical Notes:
  - Built-in lenses are code (`BUILTIN_LENSES`), not entries in the sidecar. The state response has `defaultLens`.
  - A lens is a view and hides nothing on the server; what a role cannot see is the role's rule (SEC-04).
  - Built in Wave 26a: the Overview lens is gone. A request that names it (a remembered choice in a browser, a BMO task) gets Architect, unless the project defines a lens with the ID `overview`, which is then its own. The default lens is the `defaultLens` of the person's role (`src/core/roles.ts`); a role whose lens does not exist falls back to Architect.
  - Not built: the Business, Security and DevOps lenses (Wave 19).
- Non-Technical Notes:
  - Trade-off: a role has one default lens, so people in a role start from the same view, and a person who wants another view switches it by hand. Built-in lenses are code, so changing one is a change to dp.

## Colour and overlays

### MOD - 14 - Dark theme only; ratings and cost as overlays

- Decision: the UI is dark only in 1.0.0. Objects carry characteristic ratings (1 to 5 in steps of 0.25, with a "driving" flag and a note) and monthly cost lines; cost rolls up from contained objects, with editable bands. Both show as colour overlays.
- Why: architects need quality ("-ility") and cost information next to the structure; cost is an architecture characteristic.
- Technical Notes:
  - Ratings are `dp.characteristics` and cost is `dp.cost`, on objects only, not relationships or flows. `dp.cost` is read by five core files.
  - A rating that is not a step of 0.25 between 1 and 5 is an error, never rounded. The rating control takes whole-star clicks plus a number field for quarters, shows the number beside the stars, and the overlay colours by the nearest whole band.
- Non-Technical Notes:
  - Exports have a dark background. An older dp reads a quarter rating as invalid.

### MOD - 15 - A diagram has colour of its own: lines by connection kind, a hue per pipeline, a tint per kind of box

- Decision: besides overlays, a diagram is coloured from what the model already says, with nothing stored: lines by connection kind, a hue per pipeline and a quiet tint per kind of box.
- Why: connection kind, technology and pipelines should be visible without choosing an overlay.
- Technical Notes:
  - A line takes the colour of its kind (synchronous API, message, stream, data pipeline, batch, database connection, file transfer, cloud service); with no kind it takes one from a well-known technology. Easily confused kinds also have a pattern (dashes, dots).
  - A connection with stages is a pipeline with one of eight hues, chosen by a hash of the relationship id; stages get stronger along the pipeline. A derived line is coloured only when every relationship behind it has the same kind.
  - Precedence: a hand-set fill or line colour, then an overlay, then these. A legend ("Colour", bottom left) lists what is shown and holds the switch, kept in the browser (`dp.colour`).
- Non-Technical Notes:
  - The canvas is busier by default (hence the switch). A kind guessed from a technology is used for colour only and never written to the model. Eight hues repeat when more pipelines share a diagram. The switch is per browser, not per diagram or project.

# CAN - Canvas, editing and layout

## Editing behaviour

### CAN - 01 - In-app dialogs replace browser prompt and confirm

- Decision: the browser's prompt and confirm boxes are replaced by in-app dialogs.
- Why: native boxes cannot be styled, block the page while open and let keyboard shortcuts act behind them.
- Technical Notes:
  - Dialogs take focus, keep Tab inside, return focus on close and close on Escape without clearing the canvas selection. Shortcuts do nothing while a dialog is open. A destructive confirm names the action; a prompt trims and refuses an empty value.

### CAN - 02 - Add-and-connect, readable ids and several boxes at once

- Decision: a person or system added on a context, container or component diagram is created together with a line (one request, one undo step). The first rename of a new box sets a readable id. Boxes are selected several at a time with Shift+click, Ctrl+click (Cmd+click on a Mac) or Shift+drag, and move, nudge and delete together.
- Why: a person added with no line would vanish from a container diagram, ids like `new-container-2` are unreadable, and deleting several boxes should take one question and one undo.
- Technical Notes:
  - The line goes to the system on a context diagram, else to the selected box inside the boundary, or the only box inside. With several boxes and none selected nothing is created and a notice asks for a selection; with none inside, the palette items are disabled with the reason. A line dragged onto empty canvas opens a small kind menu and creates box and line in one request.
  - The first rename of a box added in this session sends `reslug`; Escape keeps the generated id. Multi-select never takes lines, ghosts, stages or files; delete is `POST /api/elements/delete`.
  - A software system with nothing inside is one sidebar entry marked "(empty)" that opens its containers diagram.
- Non-Technical Notes:
  - An unclear target costs one extra click instead of a guess.

### CAN - 04 - Changing several objects at once is one edit

- Decision: with two or more boxes selected the panel shows the fields all selected kinds share (owner, symbol, technology, tag groups) and their colours, and a change applies to all of them as one undo step.
- Why: editing a selection one box at a time is slow and leaves several undo steps.
- Technical Notes:
  - `POST /api/elements/update` with `{updates: [{id, patch}]}`; an error on one element changes none. Technology on only some boxes is faded ("on 2 of 3") and a click adds it to all. The element panel's Incoming and Outgoing lists can be edited the same way.
  - Colours go through `POST /api/styles` with `{updates: [{target, patch}]}`, all or nothing, one undo step. Each `patch` is merged into the stored style: a key with a value sets it, a key with `null` removes it, a key not named is kept, and `patch: null` clears the whole style. The panel sends only the colour being changed. Boxes with different colours show "mixed".
- Non-Technical Notes:
  - A mixed selection shows only the fields both kinds have.

## Lines and layout

### CAN - 05 - The page layout wraps rows, uses measured insets and keeps the canvas a minimum width

- Decision: the top area is two rows that wrap instead of one bar that scrolls, with measured insets shared by the bars, the palette, the dock and the zoom buttons. A side panel cannot shrink the canvas below a minimum width. The Add palette starts collapsed when the canvas is narrow (a 1280 px window with both side panels open). The app's chrome is sized relative to the window or clamped; diagram units stay absolute. The screen-size limits live in one file that the CSS follows, and a panel in development builds lets a developer try other values by eye.
- Why: at 1024 and 1280 px the search and lens bar covered the breadcrumb and the draft strip scrolled sideways; only measured insets let fit-to-view and the quick bar use the space really free; a diagram is a drawing whose positions must not move when the window changes.
- Technical Notes:
  - Every screen-size limit is in `ui/src/layoutLimits.ts`, each with a one-line meaning: the canvas floor (420 px), the tiny window (760 px, narrower shows no side panels), the compact window (1100 px, narrower starts with the right panel collapsed, read at load), the narrow window (900 px) and the short window (720 px tall), the width from which the Add palette starts open (720 px of canvas), the canvas classes (`data-cw`) at 560, 800 and 1100 px, the rail (36 px), the drag handles (5 px), the drag bounds (sidebar 180 to 560 px, right panel 240 to 720 px) and the default panel widths, `clamp(min, share x window, max)`. The defaults ship with min equal to max (250 and 320 px), so they are constant until the range is widened. `usePanels.ts` and `App.tsx` read the limits through `ui/src/hooks/useLayoutLimits.ts`.
  - `ui/src/common/windowClasses.ts`, installed from `main.tsx` before the first render (also in hub pages and the static export), sets `data-compact`, `data-narrow`, `data-tiny` and `data-short` on `<html>` from the same media queries. The CSS uses them as `:where(:root[data-narrow]) .x {...}` rules, which keep the specificity of the `@media` rules they replaced; the only `@media` rules left are `prefers-reduced-motion`. `ui/src/styles/tokens.css` has `--layout-left-default`, `--layout-right-default` and `--layout-resizer`, equal to `layoutCssVars()`. `tests/unit/layout-limits.test.ts` keeps the CSS and the file in step and fails on a new width or height `@media` rule.
  - Crumbs truncate (middle first); the search box collapses to an icon; the draft strip and role banner are one wrapping row with Apply, Discard and Back to main always visible. The diagram re-fits on canvas resize until the person pans or zooms, not when only a dock panel opens.
  - The tuning panel, `ui/src/dev/LayoutTuner.tsx`, runs only under `npm run dev`; production builds leave it out (a unit test checks both bundles). A "Layout limits" button at the bottom-left opens it: one slider and one number field per limit, applied live and remembered in this browser (values are applied before the first render, so the compact window applies on reload); Reset all; Copy values, which gives the `LAYOUT_LIMITS` literal for `ui/src/layoutLimits.ts` and the three lines for `ui/src/styles/tokens.css`; Forget panel choices, which clears the remembered panel widths, open states and palette choice, then reloads; and Move to the other side. Keys pressed in it do not reach the app's shortcuts. Three keys still go first to listeners the app sets on the whole window: Ctrl/Cmd+S, which every page answers (CAN-12); Escape, which first closes an open menu, card, dialog or page of the app (a second Escape closes the panel); and Tab, which an open dialog of the app keeps inside that dialog.
- Non-Technical Notes:
  - Browser windows narrower than 760 px are not supported.

### CAN - 06 - Lines: right angles around boxes, a change by hand moves only what it touches

- Decision: an "Automatic" line is drawn with rounded right angles, routed together with all other lines around boxes, with line ends spread along each side of a box. Lines sharing a gap are spread into lanes and a near-straight line is straight. Each diagram has a default line shape; a line's own shape wins, and a selected line can be shaped by hand. Each diagram also has a "Technology on lines" setting, on by default. After a change by hand only the affected lines are planned again. Make room and Spread out widen a crowded diagram.
- Why: lines that turn at right angles and are separated read well; planning only what a change touches keeps the picture people know, and widening only where gaps are tight avoids the rearranging a full auto-layout does.
- Technical Notes:
  - Pure UI modules: `routing.ts`, `lineLayout.ts` (`updateLines` plans only affected lines), `labelSize.ts`, `makeRoom.ts`. Routes are computed on every render and not saved, so model files and diffs do not change. Every line is planned together only when a diagram or another version opens, on Auto-layout, and on Make room or Spread out on the whole diagram.
  - The default shape is `layouts[<diagram>].lineShape` in the sidecar (absent means rounded right angles; an unknown value from a newer version is kept). Hand-set corners are saved as `points` on the line's layout (at most 50) and win over the planner; changing shape, "Reset line shape" and Auto-layout clear them.
  - "Technology on lines" is `layouts[<diagram>].lineTechnology`, stored as `false` only when it is off, so a file without it does not change and an older dp keeps the key. It is a display setting, not model data. Off, a line's label has no technology, in its size and in its drawing. A lens's "Show type and technology" stays a box setting. The setting is a `laymeta` unit, so it counts as layout in the diff and never conflicts in a merge.
  - Make room adds space only where boxes are closer than the base gap plus room per line and label; Spread out also makes every gap about 20% larger. Both keep order, alignment and sizes, are one undo step, and act on the selection when two or more boxes are selected.
  - Limits: lines can still overlap in a shared gap and labels can sit on neighbouring lines; straight, curved and smooth lines are not routed around boxes; hand-shaped lines are not put into lanes. Whether a further routing stage is needed is decided from real diagrams before 1.0.0 is published; until then none is built.
- Non-Technical Notes:
  - A diagram can look different when reopened. A line planned again keeps clear of lines that stay but does not move them, so a crowded spot can tighten until Make room or Auto-layout is run.

## UI state and awareness

### CAN - 09 - The UI applies only the newest response and rechecks the model on window focus

- Decision: each request is numbered and only the answer to the newest is applied. When the browser window regains focus the UI compares the state `version` with the server's and reloads the model only if it changed.
- Why: quick edits and drags must not apply out of order (a box jumping back), and a focus check picks up git checkouts, other tabs and CLI edits without a push connection.
- Technical Notes:
  - No timer; the check waits while the person types or a dialog is open. A superseded response is dropped silently.
- Non-Technical Notes:
  - There is no live push: a change made elsewhere shows only when the window regains focus.

### CAN - 10 - "Needs a look" is one rule, and a proposed decision is part of it

- Decision: a decision needs a look when `decisionFlags` reports anything: a review or deadline that has come, a met trigger, an unreadable record, or the status "proposed". The top-bar badge, the Decisions page filter and the home page list use this one rule.
- Why: a page must not say "2" and show none.
- Technical Notes:
  - `decisionNeedsLook` in `src/shared/decisionAlerts.ts` is the one place. The home page list is built by the server (`src/core/homeSummary.ts`) with the same rule: one line per decision that needs a look, naming all its flags, and a test checks that the home list and the badge give the same count on the demo.
- Non-Technical Notes:
  - The badge is rarely empty in a project that discusses decisions, so it says less about urgency.

### CAN - 11 - A bell with what waits now and what was shown earlier; a warning before unsaved work is lost

- Decision: a bell at the top right (project top bar and hub pages) lists what is new since the person last looked (project pages only), what waits now and a log of the errors and notices shown earlier in this tab. Opening the bell clears its count; the rows stay until the person dismisses one or presses Clear. Every form with a Save button warns before its unsaved text is lost.
- Why: an error stays only until dismissed or replaced and a notice is gone in three seconds, so what went wrong could not be read again; a person must find out about new comments, a changed draft or a question from BMO without opening each page; typed text must not vanish with a reload.
- Technical Notes:
  - "Now" is computed from state: model load errors, drafts behind main and decisions that need a look (CAN-10); each item opens what it names. The log is newest first, at most 50, with a count of unseen ones; successes are not logged. It lives in memory (`ui/src/common/notify.tsx`) and is gone on reload. Hub pages have no "Now" part and no "Since you looked" part.
  - "Since you looked" (Wave 34) is above "Now": the notices of `core/notices.ts` (REC-01 for comments; a draft someone else changed or that is behind main; a decision that needs a look; open BMO questions in the checklist), each opening its thread, draft, decision or the checklist. The server computes them on each request and stores nothing about who read what; the kinds are in `NOTICE_SOURCES`. The browser keeps the "seen" record (`ui/src/preferences.ts`, localStorage `dp.notices:<scope>`, with `:user:<name in lower case>` when signed in; `<scope>` is the first 16 hex characters of the SHA-256 of the project's real folder path): when the bell was last opened, when Clear was last pressed, and per notice the state seen and the state dismissed (each at most 500 entries). "New" marks rows that came since the bell was last opened; the count on the bell is the new notices plus the unread log entries. A dismissed notice comes back when it changes (a new comment by someone else, a draft further behind). Two tabs agree, and an older list in one tab never takes back what another tab saw. `useNotices` (`ui/src/hooks/useNotices.ts`) loads them. The static export has no such part and makes no request.
  - One shared guard (`useUnsavedGuard`) serves every form with a Save button: the browser warns before a reload, closing the tab or Back, and dp asks before moving elsewhere in the app.
- Non-Technical Notes:
  - The log of errors and notices is not stored, so the bell says nothing about earlier reloads or other people. "Since you looked" is remembered by this browser only: clearing browser data, or another browser or computer, shows everything as new again. The yellow dot shows only when nothing is new and can hide behind a count. The browser's own warning text cannot be changed.

### CAN - 12 - Every edit is saved at once; Ctrl+S has nothing to do

- Decision: every edit is written to the model files at once, so there is no Save step. Ctrl+S (Cmd+S on a Mac) works on every page and never opens the browser's own Save dialog. What it does:
  - In a field that saves when it is left (outside a dialog), it saves that field as Tab does. A field's own refusal or the server's error says if it was not saved, and the key adds no notice of its own.
  - In a form with a Save button that has unsaved changes, it gives that form's unsaved-changes message and adds "Use its Save button."
  - In the static export, it says "Nothing to save: this is a read-only snapshot."
  - Otherwise it shows "Everything is saved; nothing to do".

  Recording a version for others is a git commit (DRF-07), not a save.
- Why: people press Ctrl+S from habit, and the browser's Save Page dialog suggests a step dp does not have.
- Technical Notes:
  - Each edit is an atomic write (`core/project.ts`); the undo history lives in the server's memory.
  - The key is handled by `ui/src/common/saveShortcut.ts`, installed from `ui/src/main.tsx` because the hub pages render outside the diagram app. Its listener runs in the capture phase, before any part of the page can keep the key, so the browser's dialog never opens. The code editor keeps its own Ctrl+S, which saves the planned file to the draft (an element marked `data-own-save`).
- Non-Technical Notes:
  - Undo history is lost when the server stops. A draft is the place for work that should not reach main yet (DRF-01).

# DRF - Drafts, compare and history

## Drafts

### DRF - 01 - Drafts are folders with a base copy; applying is a three-way merge

- Decision: a draft is a folder `architecture/drafts/<id>/` with its own model files and a `base/` copy of main as it was when the draft started; applying merges object by object and refuses when there is a conflict.
- Why: the base copy makes a three-way merge possible, so a draft can live while main keeps changing, and unrelated edits merge cleanly.
- Technical Notes:
  - `core/drafts.ts`, `core/merge.ts`, `core/modelUnits.ts`. Merge units: element, relationship, view, position, tag group, lens, style, layout entry, decision record. A change on one side wins; the same change on both is kept; different changes to one object conflict and nothing is applied. Positions and layout never conflict (the draft wins). References and model rules are checked after the merge.
  - Apply is one undo step on main and removes the draft; undo does not bring the draft back.
- Non-Technical Notes:
  - Drafts are plain files, meant to be committed; Structurizr tools ignore the folder. A conflict is resolved by editing one side.
  - Not built: rebase, a merge editor, and an undo of an apply that brings the draft back (Wave 18).

### DRF - 02 - Real code files change only when a draft is applied: code first, then the model, with rollback

- Decision: dp changes real code files only by applying a draft's planned code edits. When such a draft is applied with "Also write the planned code edits" ticked, dp writes those files to the code folder first (keeping a copy of each), then the model, then removes the draft; if any step fails, every file is put back and the draft stays.
- Why: model and code must not disagree after a failed apply; the file writes are the step most likely to fail (permissions, a file changed on disk, the size limit), so they run while the model is still untouched.
- Technical Notes:
  - `Drafts.apply` with a code journal (`core/drafts.ts`). Restore is best effort: content and permissions come back, modification times do not, and a failed restore is logged. A crash between the steps is not covered.
  - No route writes a code file on main: `PUT /api/code/file` on main is refused (403) for everyone with "dp no longer changes code files on main: open a draft and plan the change there; it is written when the draft is applied." (`CODE_ON_MAIN`, `server/routes/code.ts`). The `writeCode` flag is gone from the state's permissions; the `code` permission means "Plan code edits in a draft the person may change; they reach the code folder when the draft is applied" (`shared/permissions.ts`).
  - The code viewer labels what it shows: "Original (code folder), read-only" on main; "Original (code folder)" in a draft with no planned edit of that file; "Planned change in draft X" and "Planned deletion in draft X" for a planned edit; "Earlier version from git, read-only" for a git version. In a draft, a file with a planned edit also carries the code folder's file (`original`) and has the tabs Planned change, Original and Compare (the two side by side, with no highlighting of differences) (`ui/src/panels/CodePickers.tsx`, `FileEditor`).
  - "Open in your editor" (`POST /api/code/open-local`, permission `open`, the conditions of SEC-03) opens the code folder's file in the text editor of the computer that runs dp (macOS `open -t`; Linux `xdg-open`), for any version shown. Only source and data types are offered (`SOURCE_TEXT`, `shared/openLists.ts`: for example ts, java, go, rs, sql, css, md, json, yaml) and never a type on the never list of SEC-03, so `.py` and `.sh` files stay in dp's viewer. The path must be inside the code folder with links followed, a plain file, with no hidden part, and not in the project's own folders (SEC-02).
- Non-Technical Notes:
  - A draft without planned code edits only merges the model. The order is about a safe write, not about design: the model still leads, and code edits are planned under it. Undoing the apply restores the model, not the code files.

### DRF - 03 - Drafts record an author and show how far main has moved

- Decision: a draft records who started it and shows "main +N", the number of objects main changed since the draft's base. With sign-in on, the author is the signed-in person; everyone who may open the project reads every draft. Changing or discarding one's own draft needs `draft.edit` or `draft.discard`; another person's draft, or one with no author, needs `draft.edit.any` or `draft.discard.any` (SEC-04).
- Why: with several drafts, everyone sees who started each one and whether it is out of date before it is applied.
- Technical Notes:
  - The count is a diff of base against main, cached by main's revision. With sign-in off, the author is the name the client sends, else `git config user.name`.
  - `draft.json` also holds `changed: {by, at}` (Wave 34): the last change to the draft by someone other than its author, so the author can be told. It is written only with sign-in on, when a signed-in person other than the author changes the draft (`Drafts.noteChange`, called from the project's `onWrite` and the code plan's `onSave`); never from the CLI, `make-demo`, `--read-only` or with sign-in off; an auto layout (an edit that is not an undo step) is not recorded; other keys in `draft.json` are kept, and a `draft.json` dp cannot read is never written over. `changed.by` is read like `author`: by everyone who can open the project.
- Non-Technical Notes:
  - With sign-in off the author is a label, not an identity check. Two people share one draft only when one holds `draft.edit.any`. Until rebase exists, the count only reports the gap.

## Version selection

### DRF - 04 - The model version is chosen per request

- Decision: every API request names the version it works on (`X-DP-Model`: `main`, `draft:<id>` or `ref:<git ref>`) and, optionally, the version it is compared with (`X-DP-Compare`: `base`, `main` or `ref:<git ref>`); a draft can be compared with where it started or with main as it is now.
- Why: the server holds no "current draft", so two tabs can show different versions, a link keeps its version, and tests stay stateless.
- Technical Notes:
  - With a compare, diagrams carry `change` and `ghost` marks and `GET /api/changes` lists the changes. The UI keeps both versions in the URL (`#/d/<diagram>?m=…&c=…`). Other clients must send the header to work on a draft.
  - Rejected: a server-side "active draft" (tabs would interfere); a URL prefix per version (every route would change).
- Non-Technical Notes:
  - dp always opens on main. The browser remembers up to five versions and comparisons per project and person (`ui/src/preferences.ts`: `readRecent`, `addRecent`; nothing on the server). It records one only after it has loaded, never plain main, and lists them first, in a "Recent" group in the Drafts section and in the git select. Nothing is ever opened on its own: a page always opens on main, and a comparison is never remembered as the current version.

### DRF - 05 - Git versions are read with the git command line

- Decision: the model stored at any git ref (branch, tag, commit, `HEAD~n`) can be opened, or compared with the working model or another ref, read-only, with the same diff and overlay as drafts, wherever a version can be chosen.
- Why: no new dependency, it works with any repository git can read, and a commit's model can be cached by its hash.
- Technical Notes:
  - `core/git.ts` runs `git` with an argument list, never a shell; refs that start with `-` or contain `:`, spaces, `..` or other characters git forbids are refused. The repository is the one that holds the project's `architecture/` folder; the code folder may be in another one. This module only reads; dp's own commits (DRF-07) are a separate module.
  - Built (Wave 5b): a repository's own settings start no program. A folder that came as an archive can bring a `.git/config` that names one, and looking at a diagram must not run it. Every git command that reads a repository starts in one place (`core/gitRun.ts`), with file monitors, hooks, signature checks, prompts and every connection turned off. `git status` and `git diff` are not used, because no option turns off all the filters and diff programs they can start: dp reads both texts and compares them itself (`core/changedLines.ts`).
  - dp downloads nothing. In a partial clone, a version whose model files are not on this computer is refused with the advice to clone the repository again in full (no command to run in it: its settings could start programs), History lists such a commit without its changes, and the code files of such a version read as not there.
  - When one git command takes more than 20 seconds, dp asks that repository nothing for 60 seconds and says so. One slow or hostile repository then holds the server once, not once for each file. What git did not give in time is not called missing: a version is refused with the reason, and backtracking says that history is missing and marks no line as changed.
- Non-Technical Notes:
  - Needs `git` on the PATH (hidden without it). A commit without model files shows an empty model. It compares stored models, not scanned code.
  - Trade-off of comparing the texts itself: a file over 1 MB, a link and a file git keeps in another form (Git LFS, a filter, `ident`, another encoding) are not marked as changed, and a file that differs only in its line endings does not count as uncommitted.

## History

### DRF - 06 - History: what each commit changed in the models

- Decision: a History page (`#/history`) lists the commits that touched the model folders, newest first, with what each changed per project, and above them what is not committed yet.
- Why: it answers "what changed, when, by whom" in model terms instead of JSON lines.
- Technical Notes:
  - `core/history.ts`: each commit is compared with its parent (author, date, subject, counts and up to 12 objects: elements, relationships, flows, decisions, settings), cached per commit. "Open this version" shows it in the compare view. `GET /api/history`, 20 commits by default, 100 at most.
- Non-Technical Notes:
  - Commits outside the model folders are not listed; a commit that only changes drafts or layout says so. In a hub, each project's commits come from the repository that holds its folder. The first load of a long history is slow (one model comparison per commit).

### DRF - 07 - dp commits a project's architecture history, a project can have its own repository, and dp pushes on request

- Decision: dp commits a project's model folder (`architecture/`) when a person with `commit` presses Commit or runs `dp commit`, or, with a setting that is off by default, when a draft is applied. A project folder can be its own git repository, and dp pushes its history to the project's remote when a person with `push` asks.
- Why: drafts are branches and apply is a merge; a commit made in the tool and a repository of the project's own complete "git-style commits for architecture" and let a team share one project's history without sharing a code repository.
- Technical Notes:
  - Commit and push are their own module; `core/git.ts` stays read-only. Only paths under `architecture/`, as `git commit -m … -- <paths>`, with an argument list, never a shell. dp never amends, resets, switches branches, stashes, force-pushes or skips hooks; a failing hook or a refused push is reported.
  - The message is built in code from the draft:

    ```
    arch(<project>): <draft title>

    Why: <draft description>

    Changes: N added, N changed, N removed
    + <kind> <name>
    ~ <kind> <name>
    - <kind> <name>

    Draft: <id>
    Applied-by: <person>
    ```

  - A repository per project is opt-in when the project is created ("Give this project its own history" runs `git init`, as the demo does). In a hub, each project can then name its own code folder (`codeRoot` in `hub.json`, with the same folder checks).
  - Push goes to the project's configured remote, on request from History or `dp push`. It is refused when the remote has commits the project lacks ("pull first"); pulling stays a git command. The credential is git's own helper or SSH first, else a sealed token from the credential store (SEC-06), passed through the environment, never in arguments or git config. Test connection runs `git ls-remote`.
  - Not built: Commit and its message ([Wave 17](waves/wave-17-project-history.md)a); a repository per project and the per-project code folder (Wave 17b); push (Wave 17c).
- Non-Technical Notes:
  - Undo after a committed apply leaves the commit. The commit's author is git's identity; the person who applied is a trailer only. A team that wants git read-only leaves the setting off. A project with its own repository shares no commits with its code, so a check across both needs both checked out.

# SEC - Security, sign-in and permissions

## Server protection

### SEC - 01 - Request protection for the local server

- Decision: dp listens on this machine only by default, checks every request (Host header, origin, content type and size) and sends security headers; to listen on another interface (`--host`) it needs sign-in, `--read-only` or `--insecure`, or it does not start.
- Why: any web page open in the browser could otherwise send a request to the local server and change the model or apply a draft; the Host check stops DNS rebinding; an open server on a network without sign-in lets anyone change everything.
- Technical Notes:
  - `server/requestProtection.ts`; the start rule is `exposureProblem` in `cli.ts`. On loopback the Host must be `localhost`, `127.0.0.1` or `[::1]` (`--allow-host` adds names). A change to `/api/*` is refused when Origin is not the server's own or Sec-Fetch-Site is cross-site. A `GET` or `HEAD` to `/api/*` is refused with 403 "Cross-site requests are not allowed." when Sec-Fetch-Site is `cross-site` or `same-site` (Wave 5a; another localhost port counts as same-site); `same-origin`, `none` (a typed address) and no header (the CLI, scripts, the Vite dev proxy) pass. The page itself, outside `/api`, stays open. Bodies are JSON only, at most 5 MB. Responses carry a content security policy (own origin), a no-framing rule, `nosniff` and `no-referrer`. Unexpected errors return a generic message; the detail goes to the log.
- Non-Technical Notes:
  - Trade-off of the GET rule: a page on another origin (another localhost port included) can no longer load any dp API answer, so a dashboard or a script in a browser tab on another address cannot read the model through the browser. A request with no Sec-Fetch-Site header is not stopped by this rule; it relies on the Host check and on sign-in.
  - Scripts must send `Content-Type: application/json`. dp cannot be shown inside a frame (an editor's preview pane, a wiki or a dashboard page): open it in its own browser tab. The static export (PRO-18) is the way to share a diagram elsewhere.

### SEC - 02 - Hidden paths: never written, and read only from an allow-list

- Decision: dp never writes anywhere under a file or folder whose name starts with a dot, and reads, lists or maps such a path only when an allow-list covers it. What it reads there is masked, in the code viewer too. A link into or out of a hidden path is refused, and mapping an object to a path the list does not cover is refused when it is entered. `.env` is never read, and its values never become dp credentials.
- Why: writing `.git/config` would let commands run the next time dp calls git, and dot files often hold secrets (`.env`, `.ssh`) that must not reach the browser, a draft in git or an LLM; CI files and example settings in dot paths are still useful context.
- Technical Notes:
  - `isHidden` (`core/util.ts`) says what a hidden path is, and `core/dotPaths.ts` (built, Wave 5b) is the one rule for reading one. A path is read only when the list covers every dot name in it, none of its names is on the never-list, and it is the file's own real path. Each code source carries its rule (`CodeSource.dots`), so a tree, a file read, a search and BMO's file gate cannot disagree about a path. Writing, planning and opening on this computer have no list: they refuse every hidden path. A mapped path a model already has still loads, and `dp check` warns when the built-in list does not cover it.
  - Built in: `.github/` at the top of the code folder, and files named `.gitlab-ci.yml`, `.env.example`, `.env.sample`, `.dockerignore` or `.editorconfig` in any ordinary folder. Never, whatever a project adds: `.git`, `.dp`, `.env` and its variants, `.envrc`, and the names that hold keys, sign-in details, a program's settings or typed commands (`.ssh`, `.aws`, `.npmrc`, `.config`, `*_history` and others: `NEVER_DOTS`). Letter case is ignored there.
  - Added entries: a person with `people.manage` adds up to 50 folders or files per project on the Roles tab ("Dot files dp may read"; `GET` and `PUT /api/code/dot-paths`). They are kept in `.dp/dot-paths.json` and count only on the computer where they were saved, for that project folder and that code folder: dp keeps a hash of the saved file next to its key file, as for the added open types of SEC-03, so a list that comes with a clone, a copy or an archive opens nothing. A list that would make a users file, dp's key folder or a project's `.dp/` readable is refused when it is saved, and ignored when it is found on disk.
  - Two uses. What checks the model or writes a file that can be committed (the model's rules, `dp check`, `dp scan`, the import, the coding plan, `dp diff`) goes by the built-in list alone, so it gives the same result on every computer. What a person sees here uses the added entries too: the code tree and viewer, code diagrams, search, key code, `dp find --code`, `dp context` and what BMO reads.
  - A file read from a hidden path is read-only and masked everywhere (COD-03), the viewer included, which shows other files as they are. One that cannot be masked is refused, and "send as it is" does not apply to it. A code diagram shows files under a dot folder only when a code path names one, and the page gets no hash of a file's bytes, because a short masked value could be guessed from it.
  - Built (Wave 5a): the project's own folders are not code. When the code folder holds the project's own `architecture/` folder or BMO's hand-off folder (`architecture/import/handoff/`), no reader of code opens them (`ownFolders`, `core/project.ts`; `ownFolderTest`, `hideFolders` and `withoutOwnFolders`, `core/codeView.ts`). The readers are the code tree, `GET /api/code/file` and `/api/code/files`, the code diagram, code search, key code, BMO's file gate and code excerpts, the import digest, the import scan (a link into them under another name is skipped as "the project's own folders"; the model folder itself stays an ignored folder by its name), `POST /api/code/open-local` (refused as for a missing file: "There is no file at that path on this computer."), the progress check of the coding plan, and since Wave 33b the check and the review of an import file (a code path or evidence there reads as missing). The rule holds on disk, in a draft's planned code and at a git version, and it is tested on the real path, so a link into those folders is refused as well. When the code folder is itself inside them, all of it is the project's own. Since Wave 5b the project's `.dp/` counts too, also when it is a link to an ordinary folder.
  - A hub's users file is never code either: a project whose code folder would show it is refused with the reason (Wave 5b).
  - Code files are read and written up to 1 MB each (`MAX_BYTES`, `codeFiles.ts`): a larger file does not open for editing, and a larger save is refused, so a saved file can always be opened again. The refusal gives the file's size in bytes and says to edit it outside dp (`tooLargeMessage`, `CodeSource.sizeOf`). It applies when opening, when saving in a draft, and to a file from a git version, which was shown cut off before. The code level and BMO still read only the first 1 MB.
- Non-Technical Notes:
  - Trade-offs: an entry added on one computer has to be added on each other one that should read it; a component cannot be mapped to an added dot folder, because the model must mean the same on every computer; and a link such as `ci` to `.github` stays refused, so `.github` itself is mapped. Secrets in files with ordinary names (`config/secrets.yaml`) are not covered by this rule.

### SEC - 03 - A referenced local file opens in the system's default app, with limits

- Decision: a reference to a file on the reader's computer (a `{local}` attachment of an element, relationship, diagram, decision, comment or reply, or a decision's `local:` link) opens in the system's default app with one click, only where dp runs on this computer, and within fixed limits. A link whose label differs from its path always shows the path beside the label.
- Why: a large file is not copied into the project, it opens the way it does anywhere else on the computer, and the path shown keeps a label from hiding where a click leads.
- Technical Notes:
  - dp stores only the path text. It never copies, hashes or uploads the file, and attaching a reference touches no disk. BMO reads it only when the person picks that one file for one run (COD-03).
  - When opening is possible (`src/server/openLocal.ts`): `dp serve` serves one project on a loopback address without `--allow-host` (only then does `src/cli.ts` pass an opener; a hub, the static export and every other way of building the app pass none) on macOS (`/usr/bin/open`) or Linux (`xdg-open`); and the request came from this computer (a loopback socket address and Host, and no proxy header such as Forwarded, X-Forwarded-For or Via) and carries the header `X-DP-Open: 1`, which a page on another site cannot send without a preflight that dp never answers with CORS headers. State's `can.openLocal` tells the page; the page shows **Open** beside **Copy path** only where it is true, and Copy path everywhere else.
  - `POST /api/open-local` (permission `open`, so also on a read-only server) takes a path that a local reference stores in the version shown; any other path is refused. The path is resolved (`~/` is the home folder, every link followed) to a plain file: a folder, an `.app` bundle, a device or a missing file is refused. Neither the stored name nor the real name may be on the never list (`src/shared/openLists.ts`, seven groups, about 300 types: programs, installers, packages and plug-ins; scripts; shortcuts and settings files; web pages and markup, svg and xml included; macro-enabled Office files, add-ins and query files; archives and disk images; certificates); the real name must be on the built-in list (pdf, doc, docx, xls, xlsx, ppt, pptx, csv, txt, md, rtf, png, jpg, jpeg, gif, webp) or be an accepted added type. The bytes must not hold a program (ELF, Mach-O, PE, a Java or Android archive, dex, a browser extension, a Windows shortcut, an installer database) and must not start as a script or a desktop shortcut. On Linux the file must have no execute bit and its real path no `$` or backtick; on any system the real path holds no control character. On macOS the file must have no "Open with" set on it or in its resource fork and must not be a Finder alias or an application type (read with `/usr/bin/xattr`; refused when dp cannot check). The program gets the real path as its one argument: no shell, detached, output ignored.
  - Added types: a person with `people.manage` adds up to 50 types per project on the Roles tab of People and permissions ("Files that open on this computer", shown only where opening is possible). `GET /api/attachments/open-types` (`open`) answers the built-in list, the never list, the added types and whether they count; `PUT` (`people.manage`, and only from this computer where opening is possible) replaces the list and refuses a never-list type. The list is `.dp/open-types.json` (`{"added": [...]}`, mode 0600). dp also records, in `open-types-accepted.json` next to its key file (`keyDir()`, outside every project), the sha256 of the file it saved, per project real path. Added types count only while the file matches that record on this machine, so an open-types file that arrives by a pull, a copy or a commit never widens what opens; the Roles tab says why they are ignored and offers Save without a change, which saves the list as shown and makes it count here (`src/core/openTypes.ts`). A type is 1 to 16 lower-case letters and digits, without the dot (`OPEN_TYPE_RE` in `src/shared/openLists.ts`, used by the page and the server).
- Non-Technical Notes:
  - A path in git helps only on that machine and shows a user name unless written with `~/`. A document can run its own content in its default app, as when opened by hand.
  - Limits: any program or other account on this machine that can reach 127.0.0.1 can ask for an open, limited to referenced paths and allowed types (with sign-in on, `open` is enough). An ssh tunnel, or a reverse proxy on this machine that adds no proxy header, makes a request look local. Just before it starts the opener, dp checks again that the path still leads to the file it checked (the same real path, device and inode), and refuses with "The file changed while dp checked it" when it does not; someone who can write the file's folder can still swap the file between that check and the moment the opener reads the path, because the opener opens by path. The built-in list includes `.doc`, `.xls`, `.ppt` and `.rtf`, which can carry macros or embedded objects, as when the file is double-clicked (Office asks before running macros by default), and `.csv` opens in the spreadsheet app. macOS opens with the app registered for the type; where Linux's `xdg-open` detects no desktop it may choose the app by the content. A start that reports nothing within 5 seconds is taken as started.

## Sign-in and permissions

### SEC - 04 - Optional sign-in; permissions are checked on the server, and each project defines its roles

- Decision: sign-in is optional and off by default; with it on, the server allows or refuses each action by permission. Each project defines its own roles (a name, a set of permissions, a default lens and the tags it cannot see); a person holds one role per project, or none. Architect, Engineer and Viewer are editable presets.
- Why: a shared model needs protection from changes by accident without a hosted service, server checks hold when the UI is bypassed, and every team divides the work differently.
- Technical Notes:
  - Project permissions: `open`, `comment`, `comment.moderate` (change or delete other people's comments), `edit` (change the main model), `draft.create`, `draft.edit` and `draft.discard` (own drafts), `draft.edit.any`, `draft.discard.any`, `draft.apply`, `code` (plan code edits in a draft), `import`, `import.final`, `bmo.run`, `testing`, `checklist`, `people.manage` (give people a role, edit, copy and accept the roles, choose more file types that open on this computer, SEC-03, and more hidden paths dp may read, SEC-02), `decision.propose` (file or withdraw one's own proposed decision on main), `reference` (reference notes, project and hub; Architect only in the presets), `attach` (upload images and files and attach them to comments; with the right to change the thing too, to objects, diagrams, notes and decisions): 20 in all; the first 17 are built in Wave 26a, `decision.propose` and `reference` in Wave 3, `attach` in Wave 16a. The state's `can.openLocal` flag (not a role permission) says whether this request may open files on this computer (SEC-03); the earlier `writeCode` flag is gone (DRF-02). Hub permissions: `hub.admin` (add and remove projects and people, reset passwords), `credentials`, `bmo.settings` (change BMO's settings; with sign-in on, also let BMO read a picked file on this computer, COD-03). A wider scope is its own `.any` permission, never a field. Each new permission arrives with the wave that builds its feature. `commit` and `push` are reserved names that dp never grants, and a role file that names one is refused.
  - `server/auth.ts`: `ROUTE_RULES` gives each changing route one permission and `decide()` is the only place that answers; a route with no rule is refused to everyone but holders of every project permission. Inside a draft, `edit` and `code` follow the draft right (`draft.edit` for one's own draft, `draft.edit.any` for anyone's); on main, `edit`; `code` on main still asks for `code` and `edit`, and the code routes then refuse everyone (DRF-02). Comments: one's own with `comment`, anyone's with `comment.moderate`. Sign-in off: everyone holds every permission. `--read-only`: `open` and `bmo.run` only (a signed-in `credentials` holder may also list and test credentials, which write nothing). A git version is read-only for all. A refusal names the missing permission and the role as people see it ("You need `draft.apply` here").
  - Presets hold today's bundles: Architect, every project permission; Engineer, `open`, `comment`, `attach`, `bmo.run`, `draft.create`, `draft.edit`, `draft.discard`, `code`, `import`, `testing`, `checklist`, `decision.propose`; Viewer, `open`, `comment`, `attach`, `bmo.run`. Their default lenses are Architect, Engineer and Architect. A project with an accepted roles file gains `decision.propose`, `reference` and `attach` only after the file is edited and accepted; nothing is migrated. A role has a stable ID (a slug, kept in the users file) besides its name, so renaming a role changes no assignment.
  - Role definitions and hiding rules are a file in the project's `architecture/` folder, shared and diffed through git; who holds which role is in the users file (SEC-05). The definitions dp acts on are the accepted copy, `.dp/roles-accepted.json` (outside git); with none, the presets. A changed `architecture/roles.json` (a pull, a checkout, a hand edit, a deleted file) grants nothing until a person with `people.manage` accepts it (`dp roles accept`, or `POST /api/roles/accept` with the hash of the change they were shown), so a pull cannot grant rights; saving roles writes both files, and is refused while a valid change waits on disk. A broken accepted copy fails closed: nobody holds a role in that project until `dp roles accept` repairs it. The three hub permissions are held by the person directly (the `hub` list in the users file; an entry without it derives them: a hub-wide Architect holds all three, other roles none). Every project keeps at least one person with `people.manage`, and the hub one with `hub.admin`; a change that would leave none is refused with the reason (not with sign-in off; `dp users init` and the first `dp users add` refuse a users file nobody could manage). History and `dp diff` show role changes in plain words (`role:<id>` units); a draft never carries roles.
  - Hiding: a role's "Cannot see" list names tags or tag-group values; the server removes those elements from every read, diff, export and BMO prompt, and relationships to them show as "hidden". Comments and notes are never hidden; a thread about a hidden element shows its target as "a hidden element" (REC-01). Fields can be added to the rule later. A lens stays a view (MOD-13).
  - People and roles routes and commands (built in Wave 26a): `GET/POST /api/people`, `PATCH/DELETE /api/people/:name`, `PUT /api/people/:name/hub`, `POST /api/people/:name/password` (a generated one-time password is in that answer only, `Cache-Control: no-store`, and ends the person's sessions), `GET/PUT /api/roles`, `GET /api/roles/pending`, `POST /api/roles/accept`; `dp roles list|accept`, `dp users hub NAME --set LIST`, and `dp users add|role` take any role ID a project defines. The routes and the commands call the same functions. Removing a person also deletes their stored BMO conversations in the projects dp knows (COD-09).
  - Who sees what (owner, 2026-12-17): a person who holds `people.manage` in any project sees every account name on the hub, with a role column only for the projects they manage (they need the names to give someone a role; names are not secrets on a shared server). `GET /api/roles` answers anyone who can open the project, `cannotSee` lists included (the file is in git, so the repository shows it anyway).
  - A broken accepted copy fails closed (owner, 2026-12-17): nobody holds a role in that project until it is repaired with `dp roles accept` (which restores the presets when there is no `roles.json`); the refusal names the repair. dp never falls back to the presets, which could grant more than the accepted roles did.
  - The People and permissions page (built in Wave 26b, `#/people?tab=people|roles&project=ID`; reached from the user chip and the rail for a person who holds `people.manage` in some project or `hub.admin`, `HubInfo.canManagePeople`): a People tab (people by projects, a role, "No access" or "Default" per cell; in a project made with "Only people I add" the default reads "Default (no access: only people added)"; one project column and no "No access" in a single project; the three hub permissions as tick boxes, Add person, Reset password and Remove for `hub.admin`; the one-time password is shown once and never stored by the page) and a Roles tab (roles by permissions in plain-word groups with one sentence each, rename, default lens, delete, a new role empty, from a preset or copied from another project, reset to the presets, and the accept panel with Accept). Every change is shown in words before it is sent ("Sam: Engineer to Viewer", "Reviewer gains `draft.apply`"); the diff is computed in shared code (`src/shared/roleWords.ts`), not by a preview route, and takes effect on the next request. A refused change shows the guard's reason. "What can Sam do here?" lists a person's role and permissions in a project, and "What can I do here?" is in the user chip. With sign-in off the Roles tab works and the People tab explains `dp users init` (it never turns sign-in on). The Roles tab is read-only without `people.manage` and says that comments are visible to everyone who can open the project. People with `people.manage` get a bell notice when the role definitions changed on disk (checked again when the model shown changes, not on window focus). No new route or command: the page uses the routes and answers of Wave 26a.
  - Not built (Wave 19): hiding by tag; `cannotSee` is stored and kept, not enforced, and the page shows it read-only with no visibility symbol yet.
- Non-Technical Notes:
  - Passwords cross the network in clear text unless the server is behind HTTPS. Hiding protects what the server sends: anyone with the repository can read every file. Hiding never applies to comments and notes: everyone who can open the project sees them (REC-01). Until hiding is built, anyone who can open a project can read every field through the API.

### SEC - 05 - Access is set per hub project, including no access

- Decision: in a hub, a person holds one role in each project, or no access: every request to that project is refused and the project is hidden from everything the hub shows them. In a new hub project each person gets their hub-wide role, unless its creator picks "only people I add".
- Why: one hub serves projects with different teams; hiding, not only refusing, keeps a project's names, data and decisions out of other projects' views, where shared-catalog usage would reveal them.
- Technical Notes:
  - Assignments are in `<hub>/.dp/users.json`, outside git: a hub-wide role ID per person, used where a project has no entry, `projects: {"<id>": "<role ID>" | "none"}`, set with `dp users role NAME ROLE --project ID` (`default` removes the entry) or `PATCH /api/people/:name`, and the person's hub permissions (`hub`); read on every request. Each new account also gets a random `id` there, so that someone added later under the same name does not get the earlier person's BMO conversations (COD-09); an account made before Wave 33 has none. A role ID that the project does not define counts as no access there. Hub-wide changes need `hub.admin`; a role in one project needs `people.manage` there. The project's app gives each request the person's role there, so every permission applies per project, the catalog included.
  - No access is refused even for reading and on a read-only server, and hidden from the project list and rail, the home page, catalog usage and History; a link opens the home page. The catalog's own definitions stay visible. Hub actions need the hub permissions (SEC-04).
  - "Only people I add" (built in Wave 26b; the New project dialog offers it only with sign-in on, and a request for it with sign-in off is refused): the project's entry in `hub.json` gets `"onlyPeopleIAdd": true`. There a person with no role of their own in the users file has no access, instead of their hub-wide role, so people added later get none either (a rule on the project, not a `none` written for each person). The creator gets an entry of their own with a role that holds `open` and `people.manage` (the role they already have there, else the one they act with everywhere, else Architect, else the first such role of the project); any other person's old entry for that project ID is removed. It is checked by the last-manager guard.
  - Adopting a folder that already holds a model with "Only people I add" (adding a removed project back) keeps the roles people already have there; only those without one get no access. A failed create removes only what it made and puts the users file back, so the same request can be sent again.
- Non-Technical Notes:
  - With sign-in off nothing is hidden. It is not a boundary for files: anyone with the hub folder or its repository sees every project.

### SEC - 08 - A symbol shows who can see a thing

- Decision: one small, consistent symbol with three states is shown beside things whose visibility a person might wonder about: Anyone (everyone who can open the project: comments, the model by default, drafts), Only some (hidden from at least one role by the project's rules; hovering names who can see it) and Only you (kept only for you: your lens choice and preferences in this browser, the bell log, text you have not saved, your BMO chat). Not built ([Wave 19](waves/wave-19-lenses-for-roles.md), with the hiding rules; the People and permissions page of Wave 26 uses it from then on).
- Why: people should never have to guess whether what they write or see is shared.
- Technical Notes:
  - Applied wherever it matters: elements and fields hidden by rules, comment threads, the BMO preview's data blocks and the Permissions page. The text beside it uses plain words and no technical detail.
- Non-Technical Notes:
  - The symbol describes what dp shows to people through the app; anyone with the repository can still read every file (SEC-04).
  - Trade-off: three states keep the symbol quick to read but give no detail; only the "Only some" state names, on hover, who can see the thing.

## Secrets

### SEC - 06 - Credentials are kept by the server, outside git, and can be written but never read back

- Decision: the credentials dp uses to reach other services (LLM providers for BMO, git hosting) are kept by the server in the hub's or project's private `.dp/` folder, outside git; a value can be written but never read back through the API or the CLI. Each credential can be tested.
- Why: credentials belong to the server and the hub, not to one browser; write-only values keep keys out of pages, logs and git without depending on an operating-system keychain; a test finds a wrong key when it is entered, not at its first use.
- Technical Notes:
  - `core/credentials.ts`: `.dp/credentials.json` can be read only by the account that runs dp, in a folder only that account can open, and `.dp/` is added to `.gitignore`; no reader of code opens `.dp/` (SEC-02).
  - Stored: name, provider, scopes, note, saved date, last used, last tested, and the sealed value. No hint of the value (no last characters) is stored or shown. Lists show everything but the value; a value sealed with another key shows as "locked". Only server code reads a value (stamping "last used"). Managed with the `credentials` hub permission, which a person holds directly (SEC-04); listing and Test are allowed on a read-only server for someone who holds it, and they write nothing; add, rotate, update, remove, backup and restore are refused there. With sign-in off, the person at a read-only server is a viewer, so the Credentials page is closed there. `dp credentials add` and `rotate` read values from standard input, never from arguments; `dp credentials test`, `backup` and `restore` complete the commands.
  - Providers for new credentials: `anthropic` (Claude API), `openai`, `ollama`, `openai-compatible` (a server of the person's own that speaks the OpenAI chat API, COD-16), `github`, `gitlab`, `other`; the form and `dp credentials add` default to `anthropic`. Credentials saved earlier with `jira`, `sonarqube`, `issue-tracker`, `observability`, `llm` or `ci` still show and can be rotated and removed, but no new one can be added.
  - Test connection: a Test button on each row of the Credentials page, `POST /api/credentials/:name/test`, and `dp credentials test NAME` (exit 0 when it works, 1 otherwise) make one free call: the model list of the Claude API and of the OpenAI API (`GET /v1/models` on the pinned host, no redirects), Ollama's tags list on the local endpoint, or the model list of an `openai-compatible` server (`GET /v1/models`). That last one is made only when the BMO settings name this credential for their server, so a stored key never goes to an address it was not chosen for. The answer is "works", "refused", "can't reach" or "locked", with a plain reason; the time and result are kept as "last tested" (not on a read-only server). No value is printed, logged or returned, and error text is masked as BMO's is. The Claude API and OpenAI tests always go to the pinned public host, so a key meant for a custom endpoint in the BMO settings answers "refused". Other providers say there is no connection test for them. Git hosting tests come with Wave 17c (not built).
- Non-Technical Notes:
  - One store per hub: its projects share it, and a project's settings name the credential they use. LLM providers and git hosting are the only services dp connects to in 1.0.0.
  - Trade-off: a value that is written cannot be read back, so a lost value is entered again; a credential store of the server is also shared by every project of the hub.

### SEC - 07 - Credentials are always encrypted at rest

- Decision: every credential value is sealed on disk; there is no plain-text fallback. The key is `DP_SECRET_KEY` when set, else a key file dp creates on the first save in the person's own config folder, never in a project, a hub or git. No part of a value is shown or stored. The key, the sealed values and the BMO settings can be backed up in one passphrase-protected file. Only the account that runs dp can read the key file and the stored values.
- Why: credentials are kept in the tool, so they must be encrypted with no setup step; an optional key that nobody sets protects nothing; a lost key must not mean entering every value again.
- Technical Notes:
  - Key source order: `DP_SECRET_KEY` when set; otherwise `credentials.key`, a file of 32 random bytes dp creates on the first save in `$XDG_CONFIG_HOME/dp/` (when `XDG_CONFIG_HOME` is an absolute path) or `~/.config/dp/`. Never in a project or hub folder. The file is mode 0600 in a folder of mode 0700. dp refuses a key file that others can read, that another account owns, that is a symbolic link, or that is damaged, and never writes over it.
  - No plain-text fallback: if neither key source can be used (for example the config folder cannot be written), saving is refused with the reason and nothing is written. The server still starts. Plain values from 0.6.0 and earlier are sealed the first time a writable server or a `dp credentials` command opens the store. A read-only server never writes (no key file, no sealing, no "last used", no "last tested").
  - AES-256-GCM with a scrypt-derived key; the credential's name and provider are bound in, so a value cannot be moved to another entry. A value sealed with another key shows as "locked" and must be entered again. There is no rekey: a lost key means entering the values again. The store takes the key or its path as a parameter, so tests never touch a real config folder.
  - Backup: `dp credentials backup --to PATH` writes one file with the key in use (the key file, or the `DP_SECRET_KEY` value), the sealed values and the `.dp/bmo.json` of the hub or project. The passphrase is typed at a prompt, never an argument (12 to 1024 characters, typed twice). PATH must be absolute and is refused inside a project folder, a hub folder or a git working tree, and when the file already exists. `dp credentials restore PATH` asks for the passphrase; a wrong passphrase writes nothing. A bundle that adds or replaces the BMO settings needs `bmo.settings` as well as `credentials` (the settings choose where prompts and the stored key go), over the API and from the page; a `credentials` holder without it can restore credentials only. It lists what it would add and replace, and needs `--yes` (or a typed yes) before it replaces anything. If this machine has no key yet, the bundle's key file is installed; otherwise the bundle's values are re-sealed under this machine's key, so nothing that opens today becomes locked. The Credentials page has Back up… and Restore… buttons that ask for a path (on the server's machine) and a passphrase; their passphrase travels in the body of a request to dp's own local API (routes `POST /api/credentials/backup` and `POST /api/credentials/restore`), the same exposure as a sign-in password. Request bodies are never logged.
  - Rejected: requiring `DP_SECRET_KEY` (a barrier that ends up in a shell profile); a passphrase at start (breaks scripts and CI).
- Non-Technical Notes:
  - The key file is on the same computer as the values: this protects a folder that leaves the machine (a commit, a zip, a shared drive), not against someone already on the account; set `DP_SECRET_KEY` from a secret manager for more. Out of scope: an operating-system keychain, and protection against someone who already has the account. A lost key file locks every value until it is entered again or restored from a backup. A person tells two keys apart by name, note and "last used".

# REC - Collaboration and records

## Comments

### REC - 01 - Comments, ideas and questions live in their own files

- Decision: people with `comment` start comment, idea or question threads on an element, relationship or diagram, reply, and resolve or reopen them. Each thread is its own file, `architecture/comments/<threadId>.json`, beside the model, not in it.
- Why: discussion is not architecture: it must work on main without a draft, must not be undone by Ctrl+Z or lost with a discarded draft, and two people who add threads on different branches must not conflict in git.
- Technical Notes:
  - `core/comments.ts` is the only code that reads and writes threads. A thread is anchored to an element id, relationship id or diagram key and is the same in every version; drafts do not copy, diff or merge threads. dp refuses to write over a comments file it cannot read, and says so. A single `architecture/comments.json` from an earlier dp is read as it is, with nothing changed on disk, until the first write, which splits it into thread files and renames it `comments.json.migrated` (`-2`, `-3`, … when that name is taken); if the split fails, nothing is renamed and the write is refused. One that cannot be read is left as it is and dp refuses to write until it is fixed. One beside a `comments/` folder that already has thread files is never split again: dp ignores it and lists it as unreadable.
  - The author is the signed-in name, else a typed name, else git's `user.name`, else "Anonymous". A person changes or deletes their own threads and replies; other people's need `comment.moderate` (SEC-04).
  - Limits: 6,000 characters per comment, with a quiet hint when fewer than 100 remain; 200 replies per thread; 5,000 threads; the threads never grow past 10 MB (deleting is always allowed).
  - A thread whose object is not in the version shown is listed apart: "Deleted" (the object is gone from main and from every open draft) or "Still in main or a draft" (the object is not in the version shown but main or an open draft still has it). "Delete all threads about deleted objects" deletes only the threads the person may delete. Applying a draft that removes objects shows "N comment threads are about objects this draft removes", with "Delete them" ticked by default. Only threads the person may delete are offered (needs `comment`, and being the author or holding `comment.moderate`); the others are named and kept. The result lists what was deleted and what was kept; a failed thread delete never undoes the apply.
  - Notices ("since you looked", Wave 34, `core/notices.ts`): what is new to a person is computed on each request from what is on disk (`GET /api/notices`, and `GET /api/home/notices` for the home page); the server stores nothing about who read what. A comment is new when someone else wrote it after the person's own last comment in that thread. Signed in, the threads that count are those the person started or replied to, or whose target they own (MOD-18; for a diagram, its element's owner). With sign-in off every thread counts except the person's own comments; "me" is the name typed for comments, sent as `me`, and git's `user.name`, compared trimmed and without regard to case. A comment's arrival is the later of its own time and the thread file's modification time, so a `git pull` counts as arrival; this is approximate (CAN-11 has the rest of the notice kinds, the browser's "seen" record and the bell). A target a person's role cannot see shows as "a hidden element" (the hidden set is empty until Wave 19).
  - Counts: `dp check` prints one information line when there are threads or thread files dp cannot read (open and resolved threads, those about objects not in the main model, files that could not be read); never a warning or an error, and the exit code and `--strict` are unchanged. `dp check --json` prints `{errors, warnings, infos, comments}` with the same exit codes. `dp diff` prints "Comments: N new threads, M new replies since BASE." after the summary, counted between the thread files at the base and on disk (an old single `comments.json` included); `--format json` adds `comments`; `--exit-code` ignores comments.
- Non-Technical Notes:
  - An older dp shows comments and replies longer than 4,000 characters cut, and writes the cut text back when it saves that thread. In 1.0.0 comments travel between people through git only. Comments are visible to everyone who can open the project: no role rule hides one. A thread about an element a person's role cannot see still shows, with its target named "a hidden element" and no name. New comments show in the bell and as "N new" on the home page. With sign-in off a name is a label, not a check of who someone is (DRF-03), so every comment under another name counts as new.

## Notes

### REC - 02 - Notes placed on a diagram

- Decision: a thread about a diagram can be drawn on that diagram as a note, outside layout and line routing; drag it to move it, click it to open the thread. A note placed on or near a box is anchored to that box and follows it; a note on empty canvas keeps its point. Deleting the box turns its notes into free notes, never deletes them.
- Why: a remark about a diagram needs a place on it without becoming part of the model, and a note about a box must not point at the wrong place after a new layout.
- Technical Notes:
  - A thread keeps `position: {x, y}` in canvas units. When it is anchored, it also keeps `anchor: {id, dx, dy}` beside `position`. The note is drawn at the anchored box when that box is on the diagram shown, otherwise at `position`. Drawn by `canvas/CanvasNotes.tsx` above the diagram, so layout, routing, Make room and image exports ignore it. Added with "Add comment here…" on the empty-canvas menu; dropping a note on or near a box anchors it.
  - Anyone with `comment` moves a note; moving keeps its author and time. Resolved notes are hidden. A note is a comment, so no role rule hides it; a note on an element a person cannot see shows "a hidden element" and no name.
- Non-Technical Notes:
  - An older dp drops `anchor` when it saves that thread, and the note then falls back to its position. A free note does not follow boxes, so after a new layout it can point at the wrong place. Sticky notes (REC-03) are a different, model kind of note.

### REC - 03 - Sticky notes are model data, and BMO reads notes and comments

- Decision: a sticky note is a short Markdown card on one diagram, stuck to an object or to the diagram and stored in the model. BMO reads every object note and sticky note in the scope it is given, and the comment threads whose author holds `edit` in the project; another thread only when a person picks it. With sign-in off, every thread counts.
- Why: stickies are part of the architecture, so they travel with drafts and reach BMO; comments from people who may already change the model add no new trust, and all reach BMO as data, never as instructions (COD-03).
- Technical Notes:
  - Stored as `dp.stickies` on the diagram's stored view (landscape, context, container and component diagrams, and flows; connector and code diagrams cannot hold stickies), so it goes through drafts, undo, `dp diff`, merge and the static export. Each sticky is `{id, text, x, y, on?}`. Positions are in canvas units, as placed notes are. With `on`, the sticky is on an element or an explicit relationship shown on that diagram (on a flow only an element: its lines are steps), and (x, y) is the offset from the box's top-left or from the line's anchor point (the midpoint between the centres of its two ends; default box 225 by 120). Limits: 1 to 6,000 characters (Markdown), 100 per diagram.
  - Routes: `POST`, `PATCH` and `DELETE /api/diagrams/:key/stickies[/:id]` need `edit` (`draft.edit` in a draft), and each change is one undo step. `GET /api/notes` reads every object note and sticky of the version shown.
  - When the object a sticky is on leaves the diagram (deleted, moved off it, or a line becomes derived), the sticky is freed where it was: its stored position plus the offset. When no position is stored (a diagram never opened since), the offset is used as the point. A sticky is never deleted this way. Deleting the element a diagram belongs to removes that diagram and its stickies with it.
  - Merge: text changed differently on both sides is a conflict; position and "stuck to" take the draft's side. A sticky deleted on one side and only moved or freed on the other (as when a draft deletes the box it was on) is deleted, with no conflict; text changed on one side and the sticky deleted on the other is a conflict. `validate` reports an unreadable or over-cap `dp.stickies`, and dp never writes over it. A placed comment (REC-02) can be turned into a sticky.
  - Built (Wave 2b): notes, sticky notes and comment threads go into BMO's context pack after redaction. Each comment is its own data block, labelled with its author and the author's role (or "not reviewed" alone when sign-in is off or a person picked the thread), with its kind, time, status and replies, and is cited as `comment:<threadId>`; the citation check refuses a sticky or comment id that is not in the pack. Resolved threads go last and are dropped first under the budget; whole items are dropped, never cut, and the manifest lists them. A thread about a hidden element names "a hidden element". Not built: a role rule that keeps a note or thread out of one person's prompt (the hiding rule, Wave 19).
- Non-Technical Notes:
  - A comment reaches BMO unreviewed and can mislead an answer; the label and checked citations make that visible, not impossible. Moving a sticky shows in a draft's change list.

## Decision records

### REC - 04 - Decision records: one Markdown file per decision, part of the model

- Decision: each decision of a project is a Markdown file `architecture/decisions/NNNN-slug.md` with fixed front matter and sections, and is part of the model (undo, drafts, diffs, merge, git versions). A decision can link to web pages, code and local files, cite checklist assumptions and carry a Compliance section. The Decisions page filters by topic (tags and the objects a decision affects) and shows prose as Markdown.
- Why: Markdown reads well in pull requests next to the model it explains, and a decision is proposed and applied together with the change it justifies.
- Technical Notes:
  - `core/decisions.ts`. The front matter is a small fixed grammar, not YAML (`key: value`, `key: [a, b]`), shared with reference notes through `core/frontMatter.ts`. Unknown keys and sections are kept; `#` comment lines and blank lines in the front matter are kept when dp rewrites the file. A file that breaks the grammar is a model error and is never rewritten. Kinds: choice, conditional, deferred, time-boxed, policy, reversal. Statuses: proposed, accepted, rejected, deprecated, superseded; an accepted decision stays editable.
  - Links: a `## Links` section with one link per line, `- [title](target) — note`. Three kinds: a web link (http or https only); `code:path#L10-L20`, a plain relative path inside the code folder with no hidden segments, checked as text and opened read-only in dp at those lines; and `local:~/…` or `local:/abs/…`, stored as text only (at most 500 characters, no control characters). dp never reads, copies or uploads a local file; it shows the file name, the path and Copy path. A label that differs from its target shows the target too. A Links section that does not parse stays as written text and never becomes links. Where dp runs on this computer, a `local:` link also has **Open**, which opens the file in its default app under the rules of SEC-03.
  - `## Compliance` is optional. `assumptions: [k-…]` cites checklist assumption items (REC-05). BMO's packs carry a decision's links as path text and its Compliance section; no linked file is read.
  - Writing needs permission to change the version shown. With `decision.propose`, a signed-in person who does not hold `edit` may file a decision with status proposed on main, change it, and withdraw (delete) it while it is proposed and their own (`proposed-by` equals their name, ignoring case). The status route is refused to them, and a propose-only edit that would change anything but that one decision file is refused. `proposed-by` is set by the server on every decision created as proposed: the signed-in name, else the git user.name, else "Anonymous" (BMO's decision task records "BMO"). A request cannot set it. The names "bmo" and "anonymous" are reserved: no account can have them, so those proposals belong to no one who is propose-only. Accepting, rejecting or changing any other record needs `edit`.
  - New numbers are allocated above the numbers of main and of every open draft (file names only). Applying a draft renumbers a decision it added when main took the same number meanwhile, updates `supersedes` links, and the apply dialog shows "0007 will become 0009" before and "0007 became 0009" after (the change list does not show it). Other references to the old number go stale.
  - A merge takes a whole decision at a time: a decision changed on both sides is a conflict, and nothing is applied.
- Non-Technical Notes:
  - Revisit triggers are a checklist a person ticks; typed triggers (a date, a metric, a rule) are planned. A met trigger, a passed review or decide-by date, an expiry or a proposed status puts the decision on "needs a look" (CAN-10).
  - The page is called Decisions. Searching for "ADR" or "architecture decision record" in Ctrl/Cmd+K finds it.

## Checklist

### REC - 05 - A checklist next to the model: starter lists, checks dp makes itself, BMO's questions

- Decision: each project has a checklist beside the model, one file per item in `architecture/checklist/<itemId>.json`, with starter lists, 16 rules dp checks itself, and the questions and assumptions BMO raises in an import.
- Why: "is the model done?" becomes visible, and BMO's questions and a person's typed answers are kept instead of being lost with a draft.
- Technical Notes:
  - `core/checklist.ts` and `core/checklistRules.ts`. Not part of the model: no undo, not copied or merged by drafts. Items are tasks, questions or assumptions. A rule item is done while its rule passes and can only be skipped by hand. Model rules read the version shown; import rules read `architecture/import/`. dp refuses to write over a checklist file it cannot read, and says so. A single `architecture/checklist.json` from an earlier dp is read as it is, with nothing changed on disk, until the first write, which splits it into item files and renames it `checklist.json.migrated` (`-2`, `-3`, … when that name is taken); if the split fails, nothing is renamed and the write is refused. One that cannot be read is left as it is and dp refuses to write until it is fixed. One beside a `checklist/` folder that already has item files is never split again: dp ignores it and lists it as unreadable.
  - Assumption items can be marked `wrong` ("Mark wrong"; "Not wrong after all"); only assumptions can. Each assumption shows the decisions that cite it ("Cited by 0003, …"). A decision that cites a wrong assumption gets a "needs a look" flag (CAN-10), also on the home page and in the bell. `dp check` warns when a decision cites an assumption that is not in the checklist.
  - People with `checklist` change it on any version; others read it. Each project's roles say who holds it (SEC-04).
  - Typed answers count as typed text for the import review and go into BMO's next import turn; a ticked assumption or a skipped question is told to BMO but is not evidence.
- Non-Technical Notes:
  - Marking an assumption wrong flags every decision that cites it for a look; it changes no decision.
  - "Add as assumption…" in the decision editor makes a new assumption item and cites it from that decision (needs `checklist` and the right to change the decision).
  - Not built ([Wave 8](waves/wave-08-rules-and-presets.md)): the 16 rules reach `dp check` through the rule registry, and `dp checklist` lists the items as text or JSON, read-only, and never fails; other items never fail CI. ([Wave 31](waves/wave-31-design-review.md)): a "Design review" starter list, answered row by row by hand on a Review page.
  - The starter lists' content is reviewed before 1.0.0.

## Reference notes

### REC - 06 - Reference notes beside the model: a library of patterns and anti-patterns, with a project's entry over the hub's

- Decision: each project keeps its reference notes (patterns, anti-patterns, principles, checklists and notes) as one Markdown file each in `architecture/reference/<slug>.md`, and a hub keeps shared ones in `<hub>/reference/`. A project's entry with the same slug overrides the hub's, and the page says so. dp ships 15 starter entries that a person adds on purpose.
- Why: a team's rules of thumb belong next to the model they guide, but they are not part of the model, so editing them should not look like an architecture change or wait for a draft.
- Technical Notes:
  - `core/reference.ts` is the store and `core/referenceStarters.ts` the starter entries, written by us in our own words with book and page references. The front matter (kind, tags, characteristics, rules, sources, check) uses the grammar shared with decisions (`core/frontMatter.ts`, REC-04). Sections: Summary, Signs to look for, Why it hurts or Why it helps, What to do instead, Example, My notes. Unknown keys and sections are kept, and a rewrite is byte-stable.
  - Kept beside the model: no drafts, no undo, no merge; a write always goes to the working folder. Limits: 100,000 characters per entry and 1,000 entries per folder. A file dp cannot read is listed and never written over; a link is refused.
  - Writes need `reference` in the project; writes to the hub's entries need `hub.admin`; reads need sign-in off or access to a project (SEC-04, SEC-05). Starter entries are added with "Add starter entries" and skipped when their slug is already there.
  - A hub project cannot be created at the hub's `reference` folder or inside it.
  - Routes: `GET|POST /api/reference`, `GET|PUT|DELETE /api/reference/:slug`, `POST /api/reference/starters`, and the hub's `/api/hub/reference` routes.
  - Not built: rules that link to entries (Wave 8); BMO reading entries (Wave 11).
- Non-Technical Notes:
  - Only people with the `reference` permission (Architect, by default) change a project's library. The starter entries are a starting point for a team to edit, not a standard that dp enforces.
  - The library is in a static export by default, read-only; `--without library` leaves it out. Hub-wide entries are not exported.

## Attachments

### REC - 07 - Images and files attached to the model live in a store beside it

- Decision: images and files can be attached to elements, relationships, diagrams, decisions, notes, sticky notes and comments. Each file's bytes are stored once in the project, named by their SHA-256, and the model holds only a reference to it. dp accepts only types it can check, within a size cap, and shows them in the page only in fixed ways.
- Why: a screenshot or a runbook belongs next to the thing it explains and must travel with the project and its history, but a large or unchecked file in git is a cost and a risk.
- Technical Notes:
  - `core/attachments.ts` (`AttachmentStore`): files in `architecture/attachments/<sha256>.<ext>`. The type comes from the bytes only: PNG, JPEG, GIF, WebP and PDF, and docx, xlsx and pptx checked inside the zip. `.txt`, `.md` and `.csv` must be UTF-8 with no NUL and must not start with "<"; `.json` must parse. The file name's extension must match, at the upload and again whenever a stored file is attached under a name; the page saves every download under a name that fits the type the server sends (the type's extension is added to any other name, such as one in a file edited by hand or a note's link text; `src/shared/attachmentNames.ts`), so a text file is never saved as a script or a shortcut. Refused: SVG ("a saved SVG can run script when opened"), web pages and XML, scripts, programs, shortcuts, archives, macro-enabled and older Office files, and password-protected Office files.
  - Caps: 10 MB per file; 500 MB per project (a warning from 80%); 20 uploads a minute per person (counted in memory; with sign-in off, one count for the server). An upload streams to `tmp-<random>.part` and is renamed only once checked. Reading checks the hash and the type again, and a file changed outside dp is refused ("changed outside dp"). Links are never followed.
  - Upload: `POST /api/attachments` (permission `attach`) takes the raw file as the body. For this one request its cross-site rule replaces the JSON-only rule: `Content-Type: application/octet-stream` and the header `X-DP-Upload: 1`. A page on another site cannot send a custom header or that content type without a preflight, and dp never answers a preflight with CORS headers. The file name is in `X-DP-Name`, URL-encoded. A Content-Length over 10 MB is refused before the body is read; a body without one is cut off at 10 MB + 1 byte. The Host, Sec-Fetch-Site and Origin checks still apply (`src/server/requestProtection.ts`, `isUpload`, `uploadRefusal`). In a hub, request bodies are passed to the project as bytes (an upload as a stream), never decoded as text (`src/server/hub.ts`).
  - Serving: `GET /api/attachments/:hash` is open to anyone who can open the project, also on a read-only server. It always sends `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'` (a route's own policy is put back after the app's security headers), the type dp worked out, and `Cache-Control: private, no-cache` with the hash as ETag. Images and PDFs are inline; text and Office files are downloads. The page shows images through `<img>` from blob URLs, text as plain text in a dialog, opens a PDF in a new tab from a blob URL (a download when the browser blocks the tab), and downloads Office files.
  - References are model data: `dp.attachments` on elements, relationships and diagram views, a list of `{hash, name, type, size, by, at}` or `{local, name, by, at}`. They change only through `POST /api/elements/:id/attachments`, `POST /api/relationships/:id/attachments` and `POST /api/diagrams/:key/attachments` (`edit`, which in a draft is the draft's right; adding a stored file also needs `attach`). A decision has an `## Attachments` section between Links and Revisit triggers; a section that does not parse stays as written text. Comments and replies take attachments through the comment routes (adding a stored file needs `attach`; changing a comment's files needs its author or `comment.moderate`). Markdown `![alt](attachment:<hash>)` and `[name](attachment:<hash>)` work in notes, sticky notes, decisions and reference notes; no other image source loads. A comment's text is plain text: its files are the ones attached to it. The server sets type, size, who and when. So references go through drafts, undo, the change list, `dp diff` and merge; the store itself does not, and drafts never copy it.
  - A file is "in use" if main, any open draft or its base, an undo step, a comment, a decision, a note, a sticky note or a reference note refers to it. A value dp cannot read keeps every hash it may hold in use. A file is "unused" only when nothing refers to it and it was stored more than a day ago, by its file's modification time: a file is uploaded before the comment, note or decision it is for is saved, and an upload of the same bytes starts the day again. `POST /api/attachments/remove-unused` removes the unused files; `DELETE /api/attachments/:hash` removes the one file a person picked, whatever its age. Both need `edit`, decided on main whatever version is shown, and never remove a file that anything still refers to. `GET /api/attachments` gives the usage: files, total, cap, unused and missing.
- Non-Technical Notes:
  - Files are kept in the project's folder and so in git: each counts against the 500 MB cap and makes the repository heavier. `dp check` lists stored files nothing uses (with how to remove them), a store at or above 80% of the cap, and references to files the store does not hold.
  - Text attachments need the bytes kept as they are. On a machine where git converts line endings (for example with `core.autocrlf`), a checkout changes them, and dp then refuses to serve the file. Mark the folder as binary (`-text`) in the project's `.gitattributes`; dp does not write that file itself.
  - BMO gets the list of attached files and the text of text files only. Image, PDF and Office contents never reach it, because dp cannot check binary files for secrets (COD-11).
  - In a static export, attachments appear by name and path and the files are left out; `--without local-paths` keeps only the file name of a local one. `--with attachments` is refused until Wave 21b.
  - Files on this computer (Wave 16b): a **Reference a file on this computer** button beside the attach button in the element, relationship and diagram panels, the comment composer (new comment, reply, edit) and the decision editor stores the path text (absolute or `~/`) and a name as a `{local}` reference. Adding one needs only the right to change the thing, not `attach`, because nothing is stored. Notes and sticky notes stay Markdown-only: they take no local references. dp never reads the file for this. Where dp runs on this computer the reference has **Open** beside **Copy path** (SEC-03); BMO can read one picked text file for one run (COD-03).
  - Code files are labelled as original or planned with a compare view, and dp no longer changes real code files on main (DRF-02).

# HUB - Hub, home and catalog

## Projects

### HUB - 01 - A new project starts the way the person chooses; an existing model is adopted only after a confirm

- Decision: a new project starts with an empty model unless the person picks another start: from existing code, the sample model ("Demo bank" or `--demo`), adopting a model already in the folder, or a copy of another project. A folder that already holds a model becomes a hub project only after the person confirms; its model is then kept as it is and no template is used.
- Why: a new folder should not get files nobody asked for, an existing model must never be taken over or replaced silently, and a first-time user should find the routes into dp.
- Technical Notes:
  - `Hub.addProject` throws `ExistingModel` unless called with `adopt`; the route answers 409 with the folder and the model's name, and the New project dialog asks, then sends `adopt: true`. `--empty` is still accepted.
  - "How do you want to start?" in the New project dialog and on the empty landscape: From existing code with an LLM (recommended), From existing code without an LLM (scan only), By hand, By hand with LLM help, plus Demo, Adopt and "Start from a copy of project X". A copy takes the model without its git history, comments or drafts. A choice that needs an LLM says so when picked without one.
  - Not built: the start step ([Wave 15](waves/wave-15-guided-import-interview.md); today an empty landscape shows "Start your architecture").
  - Built in Wave 24, a copy of another project: `POST /api/hub/projects` with `template: "copy"` and `from` (the New project dialog's "A copy of another project" with a project picker). It copies the main model only: the workspace, the sidecar and the decision records. It does not copy role definitions (the copy starts with the starter roles), comments, the checklist, drafts, the import review, `.dp/`, git history or code. It needs `hub.admin` and access to the source project. It is refused when the person's role there has a non-empty "Cannot see" list (a partial copy would silently differ), for the catalog, and when the target folder already holds a model. The new folder is flagged as made by dp (HUB-05).
- Non-Technical Notes:
  - A new hub already holds the demo (HUB-05). A first-run setup wizard is planned, not part of 1.0.0.

## Home and hub

### HUB - 03 - A home page above the diagrams

- Decision: a home page at `#/home` shows a card per project, what needs a look, what is being watched, the latest decisions and, in a hub, the shared catalog in numbers.
- Why: people need one place to follow every project, its problems and its decisions.
- Technical Notes:
  - `core/homeSummary.ts`; `GET /api/home` and `GET /api/hub` answer the same for one project and for a hub (a single project is a hub of one). "Needs a look" uses the same rule as the top-bar count (CAN-10). "Watching" lists open revisit triggers and dates due within 120 days.
  - Results are cached by model revision; the git log for 30 seconds.
- Non-Technical Notes:
  - Counts come from main (drafts are a count). A project card shows an "N new" pill (grid and list views) when that project has notices that are new to this browser (`GET /api/home/notices`, which gives each project's notice keys only; the "seen" record is the browser's, CAN-11). The page changes nothing except "New project". `dp check` runs per project on the first load after a change, which is slow for large hubs.

### HUB - 04 - A hub serves several projects: `dp serve --hub DIR`

- Decision: a hub folder with `hub.json` lets one server serve several projects, each an ordinary project folder. One sign-in covers every project; a person sees only the projects they have access to (SEC-05).
- Why: a hub folder can be committed and shared so a team sees one list, and one app per project keeps every project rule unchanged.
- Technical Notes:
  - `server/hub.ts` builds one app per project on first use. The hub app answers sign-in, the hub routes and the UI, and passes every other `/api/*` request to the project named in `X-DP-Project`.
  - No project folder may hold the hub or another project, or be hidden; a folder added from the browser must be inside the hub; `hub.json` is checked on load, and project ids cannot be built-in object keys. A project can name its own code folder (DRF-07). A project entry may carry `"onlyPeopleIAdd": true` (SEC-05, built in Wave 26b; written only where true, so an old `hub.json` is read and written back byte for byte). A project entry may also carry `"madeByDp": true` (HUB-05), written only where true. Fields dp does not know, at the top and on each project, are kept when dp writes the file.
  - Logs: an error line written while answering a request names the project (in a hub) and the person (`src/core/logContext.ts`). `dp serve --log-requests` (off by default) writes one JSON line per request to standard error: time, person, project, method, route pattern, status and milliseconds (`src/server/requestLog.ts`). The route is the pattern the server registered (for example `/api/people/:name`), never the path asked for, because paths hold people's names, credential names and element and draft IDs. A request refused before a route ran (sign-in, access, permission, size, host) names the route it asked for. No line holds a value from the path, a query string, a header, a cookie or a body. In a hub, each request gives one line: the hub marks the requests it passes on in process, never by a header a client could send. Intercept points (System Testing) are not logged.
- Non-Technical Notes:
  - A hand-written `hub.json` may list a folder outside the hub, so that file must be trusted. Every loaded project stays in memory. Who changed the model is in git; a per-hub audit file is planned.

### HUB - 05 - A new hub starts with the demo project

- Decision: a new hub gets two projects: the empty shared catalog and `demo` ("Demo bank"), a copy of the sample model with its code, decisions and made-up git history. A project can be removed from the home page: first it is removed from the hub (its files stay), then, in a separate confirmed step, its files can be deleted too.
- Why: the first screen of a new hub should have something to open, and a project nobody needs should go without editing files by hand.
- Technical Notes:
  - `dp init --hub --demo` copies the demo hub (two bank projects) instead. A single-project `dp serve` gains no demo.
  - Removing a project needs the hub permission `hub.admin`. The Remove button is on each project card on the home page (not the shared catalog), in list view too. Step 1, "Remove from this hub", takes the project out of `hub.json`; its files stay, and its app and System Testing session are closed. Step 2, a separate confirmation, "also delete the files", lists every path that will go first. The project is unlisted before any file is deleted, so a failed delete never leaves it half listed; the answer names what could not be deleted.
  - The rules are in `src/core/projectRemoval.ts`. A project entry in `hub.json` may carry `"madeByDp": true`, written only where true, so an older `hub.json` is read and written back byte for byte. dp sets it only when it creates the folder: the new-project dialog on a folder that did not exist, the demo project of a new hub (`dp init --hub`, `dp serve --hub` on a new folder), and the projects `dp init --hub --demo` copies (only folders the copy created). It is never set for an adopted folder or a hand-written entry.
  - What goes: for a project made by dp inside the hub, the whole folder. For any other project, only `architecture/` and `.dp/`; the folder and everything else (for example code) stay. For a project not made by dp, a `.git` stays: dp does not yet record whether it made one (Wave 17b). A whole-folder delete takes everything in the folder, a `.git` included. Deleting never follows a link; links inside the folder are removed as links.
  - Refused (the project can still be removed from the hub): the folder is missing, is a link, has no real `architecture/` folder, its `architecture/` or `.dp` is a link, or it is or holds the hub folder, the catalog or another project. Only the exact folder in `hub.json` is used.
  - Routes (hub-level, refused on `--read-only`): `GET /api/hub/projects/:id/removal` gives the preview (folder, made by dp, whole or not, the paths, or why deleting is refused). `DELETE /api/hub/projects/:id` with body `{deleteFiles?, paths?}`: with `deleteFiles`, `paths` must be exactly the preview's list, otherwise 409 ("look again").
  - One line on standard error per removal: who, which project, and whether the files were kept or deleted. Nothing is stored.
  - Kept after a removal: each person's role of their own for the project in the users file, and its entries in `.dp/bmo.json`. Role definitions live in the project's `architecture/roles.json`, so they go with the files or stay with them. A project whose files were kept, in a folder named for its ID, can be added back with New project and that ID, which asks to use the model there (adopt); it is then not flagged made by dp, and its people get their roles back. A project made with "Only people I add" is added back the same way by ticking that box again: the people who had a role of their own there keep it (SEC-05). A project in another folder is added back by listing it in `hub.json` again; the removal dialog says which applies.
  - A new project with the same ID that does not adopt a model (a blank model, the demo or a copy) first clears every person's role of their own for that ID from the users file, before it is listed, so it inherits nobody's old access. A failed create puts the users file back.
- Non-Technical Notes:
  - Trade-off: every new hub carries a demo project that people who do not want it must remove.

## Shared catalog

### HUB - 06 - Shared elements live once in a catalog; projects keep linked copies; data shows which elements read and write it

- Decision: a hub's catalog holds shared people, systems, databases and brokers once; each project keeps a linked copy of what it uses. Data held by an element is listed with the elements that read it (R) and the elements that write it (C, U or D), each with its letters.
- Why: a linked copy keeps each project a complete Structurizr file for export, history and `git diff`; listing readers and writers shows which elements are affected by a change to a table and flags several writers, the coupling worth seeing.
- Technical Notes:
  - The catalog is a normal project folder (`<hub>/catalog/`). A copy is marked `dp.catalog`; it takes only its name, description and technology from the catalog, which cannot be changed in the project; everything else on it (notes, cost, owner, tags, its own data) is the project's. "Add from the catalog", "Link", "Unlink" and "Update from catalog" are edits (`modelEdits.ts`).
  - `dp.data` on an element lists tables, topics, queues, buckets and other data; `dp.data.access` on a relationship says which letters it has (C, R, U, D; MOD-17). `core/catalog.ts` computes users, drift, readers and writers across projects through `accessOf`, so an old `write` counts as writing. "Several writers" counts every project with an entry that has C, U or D, legacy writes included.
- Non-Technical Notes:
  - A copy's panel has "Open in catalog", which opens `#/catalog?e=<id>`: the Catalog page focuses that entry. It is not shown in the static export, which has no catalog. On the Catalog page, each entry's usage chips link to the copies (only projects the person can open) and name the copy. The panel says what a copy takes from the catalog: the name and the description, plus the technology for a container or a component.
  - Data access counts only through modelled relationships. A linked copy has no marker on the canvas. Without a hub there is no catalog; the Data page shows one project.

### HUB - 07 - In a hub, access is set per project, and catalog copies follow the catalog

- Decision: every permission check in a hub project uses the person's role in that project (SEC-05). Linked copies take the catalog's name, description and technology as soon as the catalog's main model changes, for requests that pass the project's access check; dp does not commit these changes.
- Why: one hub serves teams with different access, a copy should never lag behind the shared definition, and a person with no access must not cause writes in a project; leaving the commit to people avoids surprise commits on whatever branch is checked out.
- Technical Notes:
  - Copies are brought in step on a project request after its access check, and after each catalog change, checked by revisions; the copy is not an undo step. A copy that cannot take the name (another element has it) stays and is listed as drift. Drafts get the change on apply. Not on a read-only server.
  - Built in Wave 26a: a person who may not open a project causes no sync in it. `/api/hub`, `/api/home` and `/api/catalog/usage` sync only the projects the person may open.
- Non-Technical Notes:
  - A project's files can change on a request that only reads; the change shows as uncommitted in History and git. A person with `edit` in the catalog changes names in copies in projects where they lack it. The list of copies made is lost on restart.

# COD - Code import, code reading and BMO

## Import

### COD - 02 - A codebase comes in as a draft: a fixed-rule scan first, then a checked import file, one C4 level at a time

- Decision: dp reads the code by fixed rules first, with no LLM and no network. Proposals from BMO, the person's own coding agent or the person travel in one strict, versioned JSON import file that becomes a draft, reviewed item by item. One C4 level at a time; imported objects carry no "inferred" or confidence label. The JSON import file is the only import input. A C2 or C3 level, or a list of relationships to label, that is too large for one prompt can be asked in parts (COD-13); dp puts the answers into one draft by fixed rules, with no LLM.
- Why: the same code gives the same candidates and the same file gives the same draft, so people review proposals instead of trusting them, and an imported object is no different from a hand-made one.
- Technical Notes:
  - `src/import/`: `scan.ts` (facts, each with a file path, in `architecture/import/evidence.json`), `checks.ts` (`dp import --check`; the schema ships in the package), `importer.ts` (one new draft per import file), `intake.json` (answers the code cannot give). Levels C1, C2 and C3, one container and one draft per C3 turn; C4 files map to components by path prefix, with no LLM. BMO may propose links from components to files in a draft, each checked by the path existing.
  - The merge of parts (`src/import/mergeParts.ts`, pure): parts count in the order of their numbers, whatever order they were sent in. Field by field the first value that is not empty wins, and each different later one is a warning; evidence is joined (at most 20). Objects are the same by ID, or by type and name inside one parent; relationships by source, target and description (letter case ignored). A candidate of the scan named as an end becomes the object it turned into: at C2 found by its name, then its folder, and where it has no folder (a database of a compose file, a package at the top) by the evidence an object cites; at C3 by its folder first, and never by name the component of another candidate's folder. When that could be several objects, none is taken. What then names nothing is left out, as is a relationship between an object and what is inside it, each with a warning. The same parts and model give the same bytes. The merged file is checked like any import file and becomes one draft, whose description names the parts.
  - A draft can be made from some of the parts, and made again when more have answered. Before it is made, a code path that is gone since is left out with a warning, a label someone wrote meanwhile stays, and a suggested label that another relationship of the same two has by now is left out with a warning. A draft with no change in it is refused, with the warnings that say why. Parts that propose nothing and only ask questions still make one, as the checklist gets the questions.
  - External systems come from a shipped list of well-known services matched by fixed rules (`knownServices.ts`); entries a project adds in the intake win.
  - Built (Wave 5b), imports: the scan reads them with the one pattern table (COD-06), so every language with import patterns gives lines between components, and the fact of a component folder names its languages. `evidence.json` is version 2: it names the version of the patterns that made it, and it counts and lists the imports that match several files, for which no line is counted. A version 1 file is still read, and the Import page then says to scan again. The text of an import is stored only when it is at most 200 characters and holds no address, no `@` and no secret value.
  - Built (Wave 5b), project files: `package.json`, `pyproject.toml`, requirements files and `go.mod`, and now also `Cargo.toml`, `Gemfile`, `composer.json`, .NET project files, `pom.xml` and Gradle build files with their version catalog (`src/import/manifests.ts`). They are read by line and by bounded pattern, and a value built from a variable is left out. A Maven or Gradle module is a container candidate when it is packaged as a war, names a main class, or holds a source file with a main method or a Spring Boot class; any other module is a library and gives no candidate.
  - A component candidate lies at most `componentDepth` folders (default 2, at most 10) under the container's folder. A folder that only leads to one other folder, with no source file of its own, is not counted, so long package paths (`src/main/java/com/acme/shop/orders`) give components without a setting. Folders that hold only tests or only data, such as `src/test` and `src/main/resources`, are no other way on (a language pack says what a test is), and a build file such as `build.gradle.kts` is no source file here. A folder of tests alone is measured with every folder counted. When folders still lie deeper, the scan says how many were left out and names the setting to raise (`component-depth`). A change of this rule raises `READER_VERSION`, so the Import page asks to scan again.
  - What an import may overwrite: a field the model already fills is kept unless an earlier import wrote it (`not-empty`, `your-edit` in `importer.ts`). One exception: BMO's suggested labels (`suggest-labels`) replace a relationship's current description, whatever it is, when a person accepts the item in the draft's review; a rejected item keeps the old label.
  - The readiness analysis (`analysis.ts`, `dp scan --plan`) counts candidates, done and left per level by fixed rules and recommends step by step or one go. It shows BMO's size (tokens, passes) only when an LLM is set up, gives no time estimate, and never prints "100%": it says, for example, "all 14 candidates decided; 3 kinds of thing not counted" beside the list of what the scan cannot see.
- Non-Technical Notes:
  - People, manual steps, other repositories and languages whose imports dp does not read are not counted. A Structurizr DSL file is not read: convert it outside dp; a Structurizr workspace JSON as input is planned after 1.0.0 ([planned_features.md](planned_features.md) A20). Very large repositories are imported to C2 for the whole system and to C3 for the containers a person picks; the Import page says so.
  - Not built ([Wave 15](waves/wave-15-guided-import-interview.md)): the guided interview, with a fixed "no LLM" or "needs an LLM" badge on each step; test, doc, example, script, migration, fixture, generated and third-party folders kept from becoming components (their files still count as evidence); a question when folders look layered; the cost in money in the readiness report when a price is set; the readiness wording above (today it shows minutes and "100% decided"); BMO's component-to-file proposals.

### COD - 03 - Untrusted input cannot make itself look checked, leave dp unmasked or land in git

- Decision: dp computes each import item's review level (verified, partly verified, unverified) from evidence it can check and from text a person typed, never from what the file claims; an unverified item needs a person's explicit accept. Secret values are masked before anything leaves dp, unless the person sends a masked item as it is for one run. BMO reads nothing outside dp (the project folder and its code folder) unless the person picks that one file for one run.
- Why: an import file comes from a model or a paste, so its own claims prove nothing; each rule closes one way for untrusted input to look checked, to leave the machine or to be committed.
- Technical Notes:
  - `import/review.ts`: a person's note verifies an item only when at least 12 characters of it appear in text a person typed (the intake, feedback, a typed description); a cited scan fact counts only when it is about the item. A draft whose review is missing or unreadable is not applied. That dp finds no import between two elements counts against a proposed relationship only when it could have found one (Wave 5b): every file at the start was read, and no import there that matches several files could be the one.
  - The answer to one part of an import in parts is kept, whole, as a checked import file in the person's stored conversation (COD-09), never with its prompt. It is kept only when nothing in it looks like a secret and it holds no value that a "send as it is" choice let through, as a file with a masked value would make another draft than the one the person saw. A part that is not kept is shown and does not count. "Send as it is" for every value at once is not taken for a part.
  - `assistant/redact.ts`: one detection (`redactText`) masks secret values in everything sent and refuses an import file or decision that holds one. Since Wave 5b it also masks what stands in the commands of CI and container files (`API_KEY=… make`, `--password …`, `Authorization: Bearer …`, `curl -u user:…`, `ENV API_KEY …`); a reference such as `${{ secrets.X }}` or `$X` is no value and stays. In a JSON object that names a secret in one member, the value in another is masked (`{"name": "DB_PASSWORD", "type": "string", "value": "…"}`, in any order: `maskNamedValues`), and so is the value of an object without a name inside it (`{"name": "api_key", "schema": {"default": "…"}}`). The name alone is a name in a list: a table called `credentials` in `dp.data` or `dp.data.access` is no secret, for the export as well. That holds only in a text that is JSON as a whole and in which no value is left that a name could be about (`isPlainData`): under a key for values, in a row of a table, or given by a text in it (`"--value …"`, `"value = …"`, JSON in JSON; a word such as "data" in plain words gives none, so `"the value is …"` is not seen). In any other text, such as a line of code, a note with JSON in it or the changes of a draft, the key behind the name is masked, as before this rule, and what it holds too, and the text counts as one that may hold a secret: an import file, a decision or an export with it is refused. A value that no rule can place is then still sent to BMO. The values are masked behind all other rules, so this rule hides more and never less. A value is known by its key (`value`, `default`, `content` and a few more: `VALUE_WORDS`), and values are masked only under keys in quotes: not in `{name: "DB_PASSWORD", value: "…"}` or JSON with escaped quotes. A code file, a doc or an attachment is judged once, when the whole file is read. Still taken for a secret: a name and a value side by side in a list or a call (`["password", "…"]`), the same in words (`credentials: CU`), and a flag named like a secret with its value (`token-refresh-v2 = on`). The intake's closed paths are never opened, a hidden path only where the allow-list covers it (SEC-02), and file names that usually hold secrets are never opened for BMO, also through a link.
  - Built (Wave 25a): the preview lists each masked item (file, line, key name and kind, never the value); the person may send one item, or the whole run, as it is ("send as it is"), and the run's hash covers that choice. A per-project "not a secret" list, `.dp/bmo-not-secret.json` (`src/assistant/notSecret.ts`; read with `GET /api/bmo/not-secret`, replaced with `PUT /api/bmo/not-secret`, which needs the hub permission `bmo.settings`), stops repeat masks. An entry is a file with a key name, or a key-name pattern with `*`; it matches key names only, never values, so the file never holds a secret, and a masked item with no key name (a token shape, a private key) can only be sent as it is for one run. Both apply to every BMO task that goes through the preview, never to the credential store, `.dp/`, a hidden path or a deny-listed file name; an import file or decision that holds a secret is still refused. The Import page's hand-off (`POST /api/import/handoff`) applies the list but takes no "send as it is", because it has no hash-confirmed preview.
  - Built (Wave 5a): text that dp prints to a terminal and that a model, the code or a hand-edited file can write is shown with control characters (C0 except tab and line feed, DEL, C1, U+2028, U+2029) and direction marks as spaces (`terminalSafe`, `terminalLine`, `src/core/util.ts`): the text output of `dp bmo run` (the answer, its statements, the proposed key code, the files imports mean), `dp find`, `dp help`, `dp context` and `dp check`, and since Wave 5b `dp plan`, `dp import`, what `dp scan` prints, and the preview of `dp bmo run` (the file names, and the prompt of `--show-prompt`). `--json` is exact. Other commands that print model text (`dp diff`, `dp roles list`, `dp users list`, `dp history`) do not use it yet.
  - Built (Wave 5a): code reads skip the project's own folders (SEC-02), and BMO's file gate refuses every file when the intake or the ignore file is there but cannot be read, so a prompt is never built with files that should have been closed.
  - Tightening the intake needs `import`; removing a closed path, widening the scope or raising a cap needs `import.final`. The handoff folder and typed descriptions are git-ignored.
- Non-Technical Notes:
  - An accept is a decision, not evidence: one click accepts an item but never makes it "verified", and the review says "You accepted this; dp could not check it" (not built: Wave 15). Masking goes by key names and token shapes: it hides some harmless constants and misses a password written as a plain word.
  - Built (Wave 16b): the `localFile` selector of the tasks explain, ask and challenge (`assistant/runTask.ts`, `assistant/packAttachments.ts` `readPickedFile`) reads one text file that a local attachment of the scope names (not a decision's `local:` link), for one run. It works only where dp runs on this computer (the conditions of SEC-03 apart from the header), the request came from this computer, and, with sign-in on, the person holds the hub permission `bmo.settings`, because the file is read with the rights of the account that runs dp. The file is `.txt`, `.md`, `.csv` or `.json` (both the stored and the real name), at most 256 KB, valid UTF-8 with no NUL, in no hidden folder, and under no name dp never sends to BMO. Only a file the attached-files list holds can be picked (the list shows the first 100 files of the scope), and the file is read through one handle opened without following a link, which must be the file that was checked. Its text is masked like a stored text file and goes into the prompt right after the list, before the stored text files, so the preview's hash covers it; the prompt lists it by file name, never its folders. It is read again for the run, and a change gives the stale refusal. Nothing remembers the pick, and the chat drops it when the question or the diagram changes. With sign-in off, any program or other account on this machine that can reach 127.0.0.1 can have BMO read such a file and see its masked text in the preview, as it can use every other route. The BMO sheet and the chat show "Use this file for one run", with the path beside a label that differs from it, and, once read, "Goes with the prompt: NAME, size, N values hidden", or "NAME was read but does not go with the prompt: it does not fit in this prompt's share for attached files"; a refused pick offers "Do not use the picked file, and preview again". With the handoff route the masked text is written into `architecture/import/handoff/bmo/` (git-ignored), and run logs in `.dp/bmo/runs/` may hold it. The text templates are `@6` and help `@4`; `PROMPT_VERSION` stays 2.2.0.

## Code reading

### COD - 04 - Backtracking from a step: data, code and recent changes

- Decision: from a connector stage or a flow step, backtracking shows every step up to it with its sample data, the element doing it, its code files and their recent changes, and follows one field through every sample. Each code file is shown whole, with highlights: key-code pins, lines changed in the window, and functions that other steps' files import; a person changes the highlights by pinning (COD-15).
- Why: finding where a problem at step 8 came from needs each step's data, the code behind it and what changed lately in one place; all of it is already in the model and git.
- Technical Notes:
  - `core/backtrack.ts`, `GET /api/backtrack`. Code behind a stage: the element's code paths; behind a flow step: the relationship's and the receiver's. Per file: the last 3 commits within the window and uncommitted edits; per step: up to 15 commits that changed it in the model. Functions are found by pattern; their ranges are approximate. Nothing is cached.
  - "Recent" is the last 7, 14, 30 or n days (at most 365), 7 by default. Functions with changed lines in that window are marked.
  - Built (Wave 5b), the whole file (`ui/src/inspect/CodeLines.tsx`): read when it is opened, with each highlight named in words beside its lines. Pinned: the named things of this file in the key code of the step's element. Changed: the lines that differ from the text before the window (`core/changedLines.ts`; dp compares the texts itself, DRF-05). Used by step N: a function or class of this file that a file of another step imports and names. Previous and Next go from one highlight to the next, and a function's chip jumps to it. Pin and Unpin change the key code of the step's element, where its code paths cover the file and the person may edit it.
  - It shows the version chosen. In a draft a planned edit counts as changed; at a git version the history ends at that commit, the window counts back from it, and a commit belongs to the window by its author date.
- Non-Technical Notes:
  - Field following matches names only (case, `_` and `-` ignored), so a renamed or computed field (amountMinor → amount) breaks the chain. Without git the view still shows data, files, functions and pins. An import that matches several files marks nothing, and a class that another step uses is marked on its first line only.

### COD - 05 - The code level shows where a connection enters and leaves the code

- Decision: an element's code diagram also draws each relationship to something outside it, from the file where the call leaves or to the file where input arrives, ending at a faded box of the other element. A toggle shows only the files on a line to another element.
- Why: files drawn alone cannot show how calls from other parts of the system reach them, and a large component needs a view of only its entry and exit points.
- Technical Notes:
  - `core/codeMap.ts`. A file set on the relationship ("Files at the ends": `dp.code.from` in the source's code, `dp.code.to` in the destination's) draws a solid line; otherwise the file is guessed from imports between the two elements' files (dashed); with neither, the line ends at the element's own box (dotted).
  - Built (Wave 5b), the toggle: "Only files on a line to another element" in the code diagram's panel. It hides the other files on screen only: no box moves and the model does not change. The panel says how many files are shown, a notice on the diagram brings the hidden ones back, and the choice is kept in this browser per project, person and diagram. Lines between files do not count. When no file is on a line to another element the toggle is off and says so; it is not offered on a relationship's code diagram or in a static export.
  - An import that matches several files draws no line. The panel lists these imports with the files they match (COD-06), and BMO can be asked which one is meant (COD-10).
- Non-Technical Notes:
  - A guess can be wrong where components share files, and exists only where dp reads imports (COD-06); guessed lines are marked.

### COD - 06 - dp finds code by search, and reads imports and definitions with one pattern table

- Decision: dp finds code by plain-text search, and one table of regular expressions reads imports and definitions. Each language is a pack that holds only data; there is no code per language. The packs are Python, JavaScript and TypeScript, Java, Kotlin, Scala, C#, Go, Rust, C and C++, Ruby and PHP; Swift gives definitions only, because its imports name modules, not files. A component's pinned key code is COD-15.
- Why: code reading works the same way for every major language; a language is added with data and a test string, not a reader to maintain, and facts dp counts itself need no LLM.
- Technical Notes:
  - Built (Wave 5a), search: `where <name>` in BMO (computed, no LLM; with an LLM on, `/where <name>`), `dp find <words> --code [--scope ID] [--limit N] [--json]` (exit 1 when no file holds the name) and `GET /api/code/search?q=&scope=&limit=`. The core is `src/core/codeSearch.ts`: no index, no rule per language.
  - Search reads only what BMO may read: the file gate of `src/assistant/fileGate.ts` (`searchGate`) allows a file only when BMO's gate would open it. That means not hidden, not closed by the import intake or the ignore list, no denied name, inside the code folder, links judged by where they point, and not in the project's own folders (SEC-02). When the intake or the ignore file is there but cannot be read, no file is searched. The gate judges a path as dp cleans it, so a listed name that cleaning would change (a space at either end, a backslash) is neither read nor counted: such a link next to an open file would be judged as that file. It reads the version shown (the code folder, a draft's planned code, a git version), and only the code paths of `--scope` or `scope` when given; a scope element with no code paths is refused with the reason, since it has no code to search.
  - Search shows masked lines, and it is stricter than the code viewer, which shows a file as it is (the viewer stays unmasked). The raw text only picks candidate files; each candidate is masked by the gate, and every number of the result (whether the file matched, its tier, the hit count, the lines shown, their order, the highlight) is computed again from the masked text. A search for a secret's value finds nothing, and a file that cannot be masked is never named.
  - Three tiers, each labelled in the result: the whole name as a whole token; the same words in another naming style (`parseOrder` finds `parse_order`; only for a query that is a name: letters, digits, `_`, `-` and spaces, so `a.b(c)` is searched as typed); and part of a longer token (a query of 3 characters or more). Order: a file where a hit looks like the definition of that name first (Wave 5b; never for the third tier), then the name in the path, then the tier, then more hits, then the shorter path, then path order. Such a line is marked "looks like a definition" and is always among the lines shown. The same input gives the same bytes.
  - Caps (`codeSearch.ts`, `codeFiles.ts`, `src/shared/types.ts`): 50,000 paths listed, 10,000 files and 64 MB of text read, a 2 second time budget, 20 files by default and 100 at most, 3 lines per file, 200 characters per line, and a query of at most 200 characters. A file over 1 MB, or with a NUL byte among its first 8 KB, is skipped. A search that a cap cut says so, with how many files it could read: "Searched N of M files: ..." (with "of at least M" when the time ran out before every file was counted, and "No file was searched" when it ran out before one was read). A search is synchronous: while one runs, that process answers nothing else, for up to the time budget.
  - Built (Wave 5b), the pattern table: the format of a pack and the check of its patterns (`core/codePatterns.ts`), the packs (`core/languagePacks/`), one pass that masks comments and strings (`codeMask.ts`), the reader (`codeReader.ts`), where an import leads (`codeResolve.ts`) and one table from a file's extension to its language (`fileTypes.ts`). A pattern runs only where a statement can start: at the start of a line or behind a separator such as `;`. Only a call that imports, such as `require("x")`, counts anywhere in a line. A line of more than 2,000 characters is not read. A test fails when the engine names a language, when a pack holds anything but data, or when a pattern can be slow on hostile code.
  - A pack holds the extensions, the comment and quote marks, the patterns of imports and definitions, where an import leads, the names of project files and usual source folders, hints for entry points, and the names of test folders. Hints only suggest (COD-15): they never make a component.
  - Where an import leads, in this order: a path from the importing file; nowhere, for a text the language marks as a library; the project files that say how a project's own imports start (`go.mod`, `Cargo.toml`, `composer.json`, .NET project files); the code folder, the importing file's folder and the folders above it, each also with the language's usual source folders; and the end of any file's path, for a text of two or more parts. Then the same without the last part, and without the last two, for something inside a file. One file is a line. Several are unclear: dp lists the import with the files it matches and draws no line. None is a library. "Several" is judged against every code file, not only those of the two elements.
  - The earlier readers for Python and for JavaScript and TypeScript are gone. `tests/unit/code-reader-baseline.test.ts` compares what they found with what the table finds, and `tests/fixtures/code-reader/accepted.json` gives the reason of each difference.
  - Every place that shows such results says "Found by pattern. Imports built at run time, injected dependencies and generated code are not seen." (`CODE_COVERAGE`): the code diagram, the highlighted file, the Import page and the coding plan. The project files the scan reads are in COD-02.
- Non-Technical Notes:
  - Pattern results are approximate and say so. Where a language needs no import, dp finds none: the classes of one Java package, one C# namespace or one PHP namespace use each other without a line. A Kotlin project that leaves the first folders of its package out gets no lines from those imports. The trade-off of one table is that it finds what a line of text shows, not what a compiler knows.
  - Left out on purpose: file roles, hiding shared helpers, facts from settings files.

### COD - 15 - A component keeps its key code: files and named things a person pins, checked against the code

- Decision: an element keeps a short list of key code, the main files and the named things in them (functions, classes, types) that a person pins, at most 12. dp checks each entry against the code shown on every look, never changes the list itself, and never removes a pin. dp's hints and BMO's proposals only suggest; a person pins.
- Why: a person who reads a component needs its few main files at hand, and the list must say when the code has moved under it, so it stays true without dp rewriting what a person chose.
- Technical Notes:
  - `dp.code.key` on an element: a list of `{path, name?, line?, note?}`, at most `KEY_CODE_MAX` (12; `src/shared/types.ts`). `cleanKeyCode` (`modelEdits.ts`) cleans a save: the path is clean, relative, inside the code folder and not hidden, with no line break, control or direction character; it lies under one of the element's code paths when it has any (a code path `.` covers every file); the name passes `isKeyCodeName` (identifier characters in parts joined by `.`, `::` or `#`, at most 120 characters); the line is a whole number from 1; a name of only spaces is no name; the note is one line, cut to 200 characters (never in the middle of a character); one path and name is listed once. A stored row kept as it was passes even when the paths changed since. `storedKeyCode` is the one reader: it drops a row a hand edit made unreadable, reads no more than the first 12 entries and drops a stored name that is not a key code name, so a hand-edited file or a pushed branch cannot make a check read one file thousands of times.
  - The checks are `checkKeyCode` in `src/core/keyCode.ts`, run against the version shown through the gate of COD-06. The statuses are ok, moved (the name is on another line now), file-missing, name-missing, not-checked (no code folder, or a closed file) and outside-paths (the file is not under the element's code paths any more). A name is looked for in the masked text, so a pinned secret value reads name-missing; a closed file is not-checked and its check never says whether the file exists. The rule IDs `KEY_CODE_RULES` (`src/shared/types.ts`) are `key-code/file-missing`, `key-code/name-missing` and `key-code/outside-paths`, kept stable for the findings of Wave 6.
  - Built (Wave 5b), the definition: when the file defines the name, the check goes by the definition and not by the first place the name stands. ok means the pinned line is one of its definitions, and moved names the nearest one ("Defined at line N (pinned at line M)."). For `A.b`, a definition inside `A` wins. Where no definition is found, or dp has no patterns for the language, the name itself is looked for, as before.
  - `dp check` (`cliReports.ts`) warns for file-missing, name-missing and outside-paths, gives an information line for a moved name, and one line "Key code was not checked: ..." when the code cannot be read through the gate and some element has key code. `dp diff` shows key code in one cell of the element's row. `GET /api/code/key?owner=` (open permission) gives an element's entries, each checked, and with `hints=1` the hints; it is separate from `GET /api/state`, which reads no code.
  - Hints (`keyCodeHints`): up to 5 files of the element's code paths that the gate allows, each with the first signal that applies: name (named like the element), folder (named like its folder), entry (it looks like an entry point: a main method, a script, a web server; Wave 5b), used (its name appears in at least 3 other files of the element) or longest (the longest file no earlier signal named that is not a test). They are heuristics, say which signal gave them, and are bounded by the search caps; a cut look says "Hints looked at N of M files". They read the element's files up to those caps, which on a large folder holds the server for up to the time budget, so they are made only when a person asks for them, never when an element is opened.
  - The Key code section of the element panel (`ui/src/panels/KeyCodeSection.tsx`): a chip per entry opens the file at the line; a person adds by searching and choosing Pin on a line (a line with no name to take has no Pin of its own), or Pin file, or by picking one of the element's files; **Suggest files** shows dp's suggestions, each pinned with one click. An element with no code paths has no search, only a line that says to add its code paths first. The checks run again when the model shown, or the element's name, code paths or key code, change. Pinning needs the right to edit the element: with `--read-only` or without it, the section has no Pin. In a static export the stored rows are text only, and nothing is requested. `--without keycode` leaves key code out of an export.
  - BMO's `propose-key-code@1` (`src/assistant/keyCodeProposals.ts`): BMO proposes files and named things from the element's code, as cited statements. dp turns each cited file into a row and verifies it against the code that was sent: the cite holds, the range is at most 20 lines, the file is under the element's code paths, and a named thing's quote is the name alone (every part of it a whole token in the lines sent, its last part in the cited lines). Only a verified row can be pinned; the others are shown with the reason. The same rows come from a handoff answer (`POST /api/bmo/handoff/result`). `dp bmo run propose-key-code` prints the checked rows on standard output and the rest on standard error, and pins nothing.
  - Built (Wave 5b): the section says how many code files the element has per language, counted from their names in the first 2,000 files that BMO may read.
  - Not built: a finding for a pin that stops matching (Wave 6); BMO proposing component-to-file links (Wave 15).
- Non-Technical Notes:
  - A pinned row is checked by name only, so it follows the thing when lines move, and says so when it cannot find it. dp never removes a pin that stopped matching; the person decides.
  - The home page card's counts leave key code out, and a change to planned code in a draft does not refresh the checks while the element stays selected.

### COD - 12 - Coupling metrics are computed from the model's lines

- Decision: for every system, container and component, dp computes afferent and efferent coupling (Ca, Ce), instability I = Ce ÷ (Ca + Ce) and the cycles it sits in, from the model's relationships, not from code. A Metrics page explains each number, and a brownfield view adds facts from the scan. Not built ([Wave 7](waves/wave-07-metrics.md)).
- Why: numbers from the model work for any language, match what the diagrams draw and change with a draft; a freshly imported codebase also needs facts about its code.
- Technical Notes:
  - `core/metrics.ts`, a pure function of the model: a relationship's ends are lifted to the measured level by the diagrams' own rule. Shown in a "Coupling" panel section, an overlay, `GET /api/metrics` and `dp metrics --json|--csv`. Thresholds live in the rules (Wave 8), not here.
  - The Metrics page (`p=metrics`) gives each number's formula and an example from the model, says which classic metrics are not computed and why, and marks any figure BMO adds. The brownfield view: files per component, unmapped code, files with no import line and recent change counts, from the scan and git.
- Non-Technical Notes:
  - Every number says it counts only modelled lines. LCOM, complexity and abstractness need function bodies and fields, which dp does not read; they are not in 1.0.0 (LCOM would need a parser dependency). Importing metrics from another tool's report is planned after 1.0.0.

## BMO

### COD - 08 - BMO is on by default and sends only what the person previewed

- Decision: BMO is on by default; until an LLM is connected it answers with its deterministic commands (COD-10), and a feature that needs an LLM says "This needs an LLM: connect one". It reaches an LLM by handoff (dp writes the prompt for the person's own agent or chat app and calls no model; every task works this way, the chat included), by a command that runs the person's own agent, or directly (the Claude API, the OpenAI API, Ollama or a server that speaks the OpenAI chat API, COD-16). No prompt, code or model text is sent before the person confirms its preview. One call comes earlier: for a direct run on Ollama with no context window typed, dp asks Ollama for the model's window, sending only the model's name.
- Why: BMO is a fundamental part of dp, so it must work from the first run, also with a chat subscription and no API credits, and no text may leave the machine unseen.
- Technical Notes:
  - The server builds every prompt and picks every file; a run carries the preview's hash, which covers the prompt, provider, host, model and, for a command, the command, and also the keep-alive and the limits of a known context window when there are any. Cloud hosts are pinned. Settings (`.dp/bmo.json`, the hub's in a hub) are outside the model and git and readable only by the account that runs dp.
  - Built (Wave 25a), asking for an LLM: no dialog; a quiet line on the home page ("BMO has no LLM yet: Connect") and a "Connect an LLM" card listing the routes, shown until a route is chosen on this machine. "Not now" hides the home line only (the card still shows when a task needs an LLM); the choice "my own agent or chat app" is kept in this browser (`dp.bmoConnect` in localStorage, `ui/src/common/bmoConnect.ts`), and "Ask again" in the BMO settings clears it.
  - Built (Wave 25a), route status: `GET /api/bmo` answers `route` (`direct`, `handoff` or `none`) and `routeReady`; `dp bmo status` prints `route:` (`routeFor` in `src/assistant/settings.ts`). With "Use an LLM" off the route is `none`.
  - Built (Wave 25a), handoff for every task that is not an import, the chat included: `POST /api/bmo/preview` with `route: "handoff"` previews the prompt, `POST /api/bmo/handoff` writes it (with its manifest) to `architecture/import/handoff/bmo/`, and `POST /api/bmo/handoff/result` checks the answer (`result.json`, or a pasted `reply`) exactly as a direct answer is checked. All three need `bmo.run`; a read-only server refuses the preview and the write and allows the result. The import tasks keep the Import page's hand-off, except one part of an import asked in parts (COD-13): it uses these routes and BMO's own folder, and needs `draft.create` and `import` as well. The CLI does the same: `dp bmo run` with the handoff backend writes with `--yes-send` and prints the one line to give the agent, and `--read-result` checks the answer (`--question` gives the chat's question).
  - Built (Wave 25a), Test per route: `POST /api/bmo/test` (`bmo.settings`; also at hub level for the direct route). Direct lists the provider's models. Handoff calls nothing: it checks the folder, writes and removes a probe file, and checks that a `result.json` there is not older than the manifest; that freshness check goes by file ages and is approximate.
  - Built (Wave 25b), the command backend: the backend `command` with the setting `command: {argv, timeoutSeconds}` (`src/assistant/settings.ts`, `src/assistant/commandBackend.ts`). Rules: 1 to 32 arguments with no NUL or line break, `argv[0]` a bare program name or an absolute path, a timeout of 5 to 1800 seconds. It is set with `bmo.settings`, from the CLI (`dp bmo set --backend command --command-arg ARG ... --command-timeout N`, `--clear-command`) or the BMO settings page. dp starts the program with no shell, in the project's BMO handoff folder, with only an allow-list of environment variables (PATH, HOME, USER, LOGNAME, LANG, LC_ALL, LC_CTYPE, TMPDIR, TERM; names matching KEY, TOKEN, SECRET, PASS or CRED are dropped; `DP_SECRET_KEY` never passes), the handoff prompt on standard input, and reads the answer from `result.json` if the program wrote one, else from standard output through the paste check. Standard output is capped at the answer limit and standard error at 64 KiB; the timeout and the cap kill the whole process group. The run ends when the program exits (a helper it left holding the pipes is killed then), and dp kills the program's group when the request is aborted and when dp exits or gets SIGINT, SIGTERM or SIGHUP. One command run (or Test) at a time per project: they share the handoff folder, and a second gets 409. An HTTP answer says only how the program ended ("The command ended with code N.", not found, timeout, cap) and never carries its output; only the CLI prints the first line of standard error, masked and cut to 200 characters, as "The program said: ...". The argument list is only what the person set: nothing from the model, the code or the request is added. The preview shows the command and its hash covers the arguments and the timeout. A read-only server refuses the command route, import tasks are refused on it (they use the Import page's handoff), `dp bmo eval` refuses it, and Test runs it once with the prompt "ping" (at hub level in a temporary folder that is removed after). Anyone who can change BMO settings can make dp run this program on the machine dp runs on; the settings page says so. A command counts only when it was accepted on this machine (security review of Wave 25b, `src/assistant/commandAccept.ts`): a cloned or copied folder can bring a `.dp/bmo.json` with a command of its choice, and dp never runs one that nobody accepted here. An acceptance is the sha256 of the canonical `{argv, timeoutSeconds}` keyed by the real path of the folder holding `.dp/bmo.json` (the project, or the hub in a hub), kept in `bmo-commands-accepted.json` next to dp's key file (`$XDG_CONFIG_HOME/dp/` or `~/.config/dp/`, mode 0600, written atomically, never through a link), outside every project. A command with no acceptance is route `none` with "This command was not set on this machine. Check it and accept it in the BMO settings, or run dp bmo set --accept-command."; a run, a Test and `dp bmo run --yes-send` start nothing for it, and the status still shows the command and says it is not accepted. Saving a command typed on this machine accepts it (`dp bmo set --command-arg`, or `PUT /api/bmo/settings` with other arguments than an unaccepted command in the file); saving the same arguments as an unaccepted command (a form sent back as shown, `--backend command` or `--command-timeout` alone) accepts nothing. The accept step shows the whole command: `dp bmo set --accept-command` (given alone; it prints what it accepted) or the settings page's "Accept this command" (`POST /api/bmo/command/accept` with the hash the status showed, `bmo.settings`, 409 when the command changed since, refused on a read-only server). Any change to the command in the file, and a copy of the folder at another path, needs a new accept. `--clear-command` removes the folder's acceptance.
  - Built (Wave 25b), the paste box: `checkPaste` (`src/assistant/pasteCheck.ts`) reads a pasted reply and names what is wrong: cut off, wrapped in prose with no JSON found, not valid JSON (with line and column), several blocks, empty or too large. Prose around one valid block is accepted with the note "dp read the JSON inside your reply and ignored the text around it." A result written for another prompt (the folder was rewritten) is refused with 409. Each failure comes with a message the person can paste back to the chat app. The `prompt.md` wrapper asks a chat app for one fenced `json` block; the wrapper is not part of the hash, so no template version changed. The import paste (`POST /api/import/handoff/result`) uses the same check.
  - Context window (built, Wave 14a; where the number comes from and what is kept for the reply are in COD-16): when a model's window is known, a prompt over what it leaves for input is refused before anything is sent, naming the window, its source, the estimate and what to narrow. This takes the place of the refusal by the pass budget (the budget plus at least 32,000 tokens of room), which applies only while no window is known. The pass budget stays the most dp fills a prompt up to by itself.
  - Turns (built, Wave 33): a turn is one previewed run, with its own list of what went in and was left out and its own hash. A chat question too large for one prompt is split into turns (COD-09), and an import of C2 or C3 or the label suggestions into parts (COD-13); nothing confirms several at once. A turn or part is run directly or through the handoff folder; the command backend does not run a part of an import. A C1 import, a description, explain, challenge and the draft tasks are asked in one request and refused when too large. When the provider itself says a prompt is too long, the answer (413) carries a smaller window to try, and a stored turn stays open.
  - The preview shows the estimate (tokens ≈ bytes ÷ 4) and the cost when a price is set.
  - Running is `bmo.run`, a permission of each project's roles; a task that makes a draft also needs `draft.create`, one that writes into a draft needs permission to change it; settings change with `bmo.settings`, a hub permission. BMO's own role list (`allowedRoles`) is gone: a server that may write moves an old list into the roles once, at start (and in `dp bmo set`): a preset role the list left out loses `bmo.run` in the project(s) it covered. Until every project is moved the old fields stay in `.dp/bmo.json` and the old refusal still applies; a read-only server never moves it.
- Non-Technical Notes:
  - Built (Wave 25a, 25b): the Connect card, the home line, the route status, handoff for every task, a button that copies the one line to give the agent, the paste box and the command backend. Built (Wave 14a): the context window and the size shown against it before a run. Built (Wave 33): chat questions split into turns; imports of C2 and C3 and label suggestions split into parts.

### COD - 09 - BMO chat: questions about named objects, every message previewed

- Decision: the chat (the `ask` task) answers a question about the objects the person names (typing `[` suggests them), the diagram being viewed, or the whole model, and carries the latest earlier turns. Every message shows a preview and is sent with its hash. A question too large for one prompt can be split into turns, each previewed and sent on its own. Conversations are stored, private to the person: the newest 50 per person and project, with secrets masked.
- Why: people ask about specific parts of the architecture and come back to the answers, and the preview keeps "what was shown is what goes", so the chat opens no unseen way for text to leave.
- Technical Notes:
  - The server builds the prompt from selectors: object ids (up to 50; a 51st is refused), the viewed diagram (the context when no object is named), a lens (Architect when none is given) and up to 6 earlier turns. Diagram and lens are optional; the preview always names the ones used. Each object brings its parents, contents and relationships; code excerpts pass the import digest's file gate and redaction. When the parts do not fit what dp fills up to, the oldest turns go first, then the last-ranked excerpts, and the preview says what went.
  - Code has no fixed cap of its own: it follows the model's context window (COD-16). With no window known, only the run budget and the intake's budget limit it, and the sheet says "limit not set". One question opens at most 24 files for one or two objects, 12 more for each further one, and never more than 200.
  - "Ask again with X included" (the `include` selector, at most 20 items) is offered for an item left out for its size, but not for a file picked on this computer, which goes with one run only. It names only something the question reads anyway, and the file gate still applies.
  - Splitting (`src/assistant/turns.ts`): by the objects the question names (two or more), else by the one object it names and its children, else, with no object named, by the boxes of the diagram in view. No item is cut in half. At most 20 parts, then one turn that combines their answers (nothing to combine when there is one part). When whole parts would be more than 20, the objects are spread over 20 and the parts say what is left out; one object that does not fit alone is refused, naming the limit, the estimate and what to narrow. The same model, code and settings give the same parts.
  - One turn stays the default. When material is left out for its size, the preview offers "Split into turns". The plan of turns comes first ("Plan the turns") only when one turn would be refused as too large or would leave out an object the person named; "Send in one turn anyway" stays when it fits.
  - The turn that combines the answers (`ask-combine@1`) is given the parts' shown statements as data labelled as unverified earlier answers, and nothing of the model. It cites them as `answer` ("2.3": part 2, statement 3); a combined statement is never rated above what it cites, and held-back statements never go in.
  - An answered part can be asked again until the answers are combined, and the combined answer until another question follows. "Plan the rest again" plans every object no answered part covers and keeps the answered parts. The chat offers it while a part waits, and makes it the thing to do after a turn was too long or its preview failed.
  - A conversation is stored in the project's `.dp/bmo/conversations/`, one folder per person, each file sealed with a key kept outside every project ([security model](CONTRIBUTING.md#code-import-and-bmo)). It holds the question, the selectors and each turn's answer, never a prompt. Only its owner can list, open or delete it, and removing the person removes it. A conversation of over about 1 MB takes no new question. An import asked in parts is stored the same way, as a conversation of its own (COD-13): it counts in the 50, the Import page lists it, and the chat lists questions only.
  - For a stored conversation the server takes the earlier turns from it; a request that brings its own is refused. When the conversation cannot be stored, the earlier turns come from the browser and the chat stays in the tab. Either way they go in a data block marked as earlier conversation.
  - In the chat only questions are split into turns and stored; imports and labels are split into parts (COD-13). Explain, challenge and the draft tasks are neither. Fixed commands such as `/find` are not stored, and `dp bmo run` neither splits nor stores.
  - Built (Wave 25a, 25b): by handoff, each question is one handoff file (`architecture/import/handoff/bmo/`) with the earlier turns included, and the reply is checked as a direct one is. The paste box checks a pasted reply and names what is wrong (COD-08). The chat app limit is a number the person types, kept in this browser (`dp.bmoChatLimit`), and shown against the size of the copy block; when the model's context window leaves less than that number, the smaller of the two is shown. The kind of chat app (a coding agent or a chat app) is also remembered here (`dp.bmoChatApp`).
- Non-Technical Notes:
  - One extra keypress per message, and one preview per part of a split question.
  - A reload keeps the chat: the header lists your conversations to open, continue or delete. Nobody else sees them in dp; a person with access to the machine's files can read them.
  - The preview names the diagram and lens used (`scope` in the preview, shown in the sheet) and the template as `id@version`. The answer is a list of cited statements checked by dp (COD-10).
  - A moved or copied project can leave old conversations unreadable: they are tied to the computer's key, and for an account made before Wave 33 to the place of the users file. Conversations made with sign-in off are not shown while it is on.
  - At a window of about 4,000 tokens most questions cannot be split, because the fixed text takes most of it.
  - A value BMO rewrites or splits across its answer is not recognised by the masking. An answer sent "as it is" shows the real value in the open tab and the masked one after a reload. An answer that could not be stored is not among the earlier turns of the next question; the chat says so under it.

### COD - 10 - dp computes what it can, labels what BMO proposes, and BMO works without an LLM

- Decision: what dp can work out by fixed rules it computes, and only the rest is asked of an LLM; every result says which it is (computed, approximate, heuristic, or proposed by BMO), and each BMO task names its computed parts first. BMO always has commands that need no LLM, and a person with `bmo.settings` can turn LLM use off. BMO's answers are measured against fixed cases.
- Why: architects need answers they can check and repeat; an LLM is used where rules cannot decide, its share is always visible, and its quality must be measured, not assumed.
- Technical Notes:
  - The commands (`find`, `help`, `show`, `notes`, `decisions about`, and `where` since Wave 5a; later waves add more) read the model, notes, decisions, comments, reference notes and the docs; `where` reads the code (COD-06). They are also `dp find`, `dp help` and `dp context` (GET routes only). Their results are computed and carry no BMO label. With an LLM on, a chat line runs a command only when it starts with `/` (`/find payments`, `/show api-application`, `/notes`, `/decisions about x`, `/help ...`, `/where parseOrder`), so a question that starts with a command word goes to the LLM; with no LLM the bare form and the `/` form both run, and `decisions` without `about` is free text. `where` runs only with exactly one name-like word after it (`where parseOrder`, `where Orders.create`); `where is the payments code?` is free text.
  - Built (Wave 5a): `propose-key-code@1`, BMO proposing an element's key code (COD-15). BMO proposes the files and named things as cited statements; dp then checks each row against the code that was sent, and only a row that passes can be pinned. Computed: the checks, the hints and the search; proposed by BMO: the rows, with their reasons.
  - Built (Wave 5b): `resolve-imports@1`, BMO saying which file an import means when it matches several (COD-06). Computed: the list of such imports and the files each one matches, from the version shown. Proposed by BMO: the choice and its reason, as a statement with two cites, the import's own line and lines of the file it means. dp checks each row (`src/assistant/importChoices.ts`): both cites hold, the first covers exactly one listed import, and the second is in one of that import's files. A row that fails is shown with the reason. It is only shown: no line is drawn from it and nothing is saved. With no such import the task is refused, and a file BMO's gate closes is not named.
  - Built (Wave 2b), the "Use an LLM" switch (`enabled` in the BMO settings, changed with `bmo.settings`): with it off, BMO builds no prompt, sends nothing, writes no handoff file and calls no backend; this is checked before any injected test backend. `dp scan --prompt`, the Import page's hand-off (`POST /api/import/handoff`) and `dp bmo eval --preview` and `--yes-send` are refused with "LLM use is off in the BMO settings."; `dp scan` and `dp bmo eval --canned` still work. `dp bmo status` prints "LLM use: on" or "off". With no LLM for a feature that needs one, it says "This needs an LLM: connect one". Free text with no LLM runs as `find` and says "Searched; no LLM is on." The chat uses the commands whenever no route is ready. "Use an LLM" is asked on use: the Connect card appears when a feature that needs one is used.
  - The scan, checks, review levels, citation checks, search, metrics, rules, round plans, the plan of turns and parts, the merge of an import's parts and the size check never call an LLM.
  - Built (Wave 1): every text answer is a list of statements with cites (`model`, `file`, `decision`, `note`, `doc`, `fact`, `sticky`, `comment`, `attachment`; the turn that combines the parts of a split question cites only the parts' statements, as `answer`, COD-09). `src/assistant/citations.ts` checks each cite against the pack that was sent, never against the repository: an id in the model version, a path and lines inside a sent excerpt, a quote found there, a decision, note, sticky note, comment or fact in the pack. A statement is cited, partly cited, general (shown, marked), or has no citation or a bad cite; a statement that refers to something in the pack and has no valid cite is held back under "N claims without a valid citation". What counts as referring to something is an approximate rule (names, ids, paths, decision numbers, numbers in the pack, count claims); it leans to holding back. The label reads "BMO · provider/model · N of M statements cited · not checked by a person"; a cite chip only reveals something inside dp, never a URL from the model.
  - Built (Wave 1): one fixed template per situation in `src/assistant/prompts.ts` (`explain-object`, `explain-relationship`, `explain-diagram`, `ask`, `ask-part` and `ask-combine` since Wave 33, `challenge`, `draft-summary`, `decision-from-draft`, `import-level`, `describe-to-model`, `suggest-labels`, `help`, `propose-key-code` since Wave 5a, `resolve-imports` since Wave 5b and `import-level-part` since Wave 33 (a part of a label list uses `suggest-labels`); versions: the text templates `@6`, `decision-from-draft@2` and `help@4` (the handoff variant names the BMO handoff folder, Wave 25a; the rule on a file picked on the person's computer, Wave 16b), `import-level`, `describe-to-model` and `suggest-labels` `@3`, `propose-key-code@1`, `resolve-imports@1`, `ask-part@1`, `ask-combine@1` and `import-level-part@1`; `PROMPT_VERSION` 2.2.0), never generated and not set per project; the preview and the run log show `id@version`. Each run log entry also holds the sampling, the pack (hash, blocks, what was left out) and the citation counts.
  - Sampling: temperature 0 and a seed where the API takes them, recorded in the run log (`samplingFor`). The Claude API refuses `temperature` and has no seed at the API version dp sends, so none is sent; OpenAI gets both for the gpt-4o and gpt-4.1 families only; Ollama and a server that speaks the OpenAI chat API get both. Nothing promises a repeatable run.
  - [docs/determinism.md](determinism.md) holds the classes, the level table, one row per feature and, for each BMO task, what dp computes first and what BMO proposes. Each wave adds its rows.
  - Evaluation (built, Wave 30): case files in `demo/bmo-eval/` (a scope, the expected cited facts, the expected unknowns, forbidden references) run over a temporary copy of the demo model. `dp bmo eval` builds every prompt and scores the answers on ids and citations, never on wording (`src/assistant/eval.ts`, `evalScore.ts`); expected unknowns are matched by whole term, which is approximate. `--canned` scores the shipped answers with no network; `--preview` writes the prompts and one combined hash; `--yes-send HASH` sends only if the hash matches. A case whose prompt is over the model's context window is not sent: it counts as `too-large` and the exit code is 1. A low score never changes the exit code. A case can also be one turn of a split request, with the other parts and their replies fixed in the case: the turn that combines the parts of a question, or the last part of a level.
- Non-Technical Notes:
  - dp does not check whether a cite supports the claim; the evaluation measures cites and expected facts, not whether an answer is good.
  - With no LLM, a free-text question gets a search, not an answer.

### COD - 11 - BMO can reach what dp holds about a scope, but not files outside dp

- Decision: everything dp holds and shows about a scope can reach BMO: the model, notes and sticky notes, decisions, comments, the project's roles and permissions, and attachments stored in the project. Each kind has a place in the scope's context pack and in the search, and the pack says what was left out and why. A file outside dp (a local path) is read only when the person picks that one file for one run.
- Why: an answer must not miss what a person sees on screen, and BMO must not reach into a person's own files or fill its context with them.
- Technical Notes:
  - A new kind of data is added in one place in the pack builder; a test walks the fields the panels show and fails if one is neither in the pack nor named as left out. Items are dropped whole, in a fixed order, under the budget.
  - Text written by people goes in labelled data blocks after redaction, each with its author and the author's role, never into system text. Of attachments BMO gets the list and the text of text files; image, PDF and Office contents are not sent because dp cannot scan them for secrets.
- Non-Technical Notes:
  - Built (Wave 1): `src/assistant/contextPack.ts` builds every pack: a manifest first, a fixed block order, a share of the budget per block, items dropped whole (code excerpts are still cut at the per-file byte limit, and the manifest says so), the same bytes for the same input. A visibility rule is an input, empty until Wave 19; hidden items are never named. Decisions about the scope (with their deciders and date), the screen's fields (`PACK_FIELDS`, checked by a test against the property list and the panels) and Markdown docs under the code root (through the file gate) are in. The manifest names as left out on purpose `dp.sensitive`, `dp.details`, `dp.run.url`, `dp.ui.url`, `url`, `dp.links`, `dp.example`, stage examples and `dp.stepData`.
  - Built (Wave 2b): notes, sticky notes and comment threads are in the pack (REC-03), each comment block with its author and role; roles and permissions in plain words go in for the `ask` template; `find` searches notes, sticky notes, comment threads, roles, permissions and the help sections.
  - Built (Wave 16a): the `attached-files` block of a pack and of `dp context` lists every attachment on the scope (name, type, size, who, when, where). The text of a text file goes in after masking, cut at 16,000 bytes. An image, a PDF or an Office file is listed only, as "contents not sent": dp cannot check it for secrets. A file on the person's computer is listed by its file name only and is read only when the person picks it for one run (COD-03). A file whose name looks like a secrets file is listed with its contents left out on purpose. An answer can cite an attached file (cite kind `attachment`).
  - The text is not vetted: it reaches the model labelled, masked and cited, not checked, and an item dropped for size can still be missed. A switch per kind of source is planned after 1.0.0.

### COD - 13 - Large codebases are read in parts: rounds planned by dp, and stored digests

- Decision: work too large for one run is split into parts, never cut: dp plans rounds over the system (the system, each container, the components that matter), more for a bigger or more tangled system, and keeps a short digest per container and component that later runs reuse instead of the code. Each part is previewed and confirmed on its own.
- Why: one run cannot hold a large codebase; parts keep each request inside the model's limits and keep the person in the loop as understanding grows.
- Technical Notes:
  - A round returns cited statements and questions; the number of questions allowed grows with size and tangle, and the person's answers carry into later rounds. Round state lives in `architecture/import/`, outside the model, and holds no prompt, excerpt or secret.
  - A digest has a computed part with a hash of the files it was built from, and an optional BMO summary labelled proposed. The computed part, the index and accepted summaries are committed; proposed summaries are git-ignored. A stale digest is shown as out of date and rebuilt only on request.
  - Turns are one mechanism (built, Wave 33). A chat question too large for one prompt is split into numbered parts, each previewed, on every route, the handoff and the paste box included (COD-09). The split follows the context window (COD-16), not the chat app limit typed in the browser. Rounds and digests are to use the same turns.
  - Imports in parts (built, Wave 33): C2, C3 (one container) and the label suggestions (`src/assistant/importParts.ts`, `turns.ts`). The units are the scan's candidates that are not ignored, ordered by folder and then ID, or the relationships with no label or only "Uses". No unit is cut, and there are at most 20 parts. A part must hold the facts of its units, the import lines that touch them, the files behind those facts, the entry points (at most 5 per unit) and at C3 the first 3 files of each folder; other files only fill what room is left. A part whose main files do not fit even alone says so. What belongs to no candidate goes with the first part. A part is told what the parts before it proposed and which candidates of the other parts have no object yet, and may name such a candidate as the end of a relationship. Its answer is checked like any import file, on a copy of the model with the earlier answers applied, and makes no draft. dp then merges the answers into one draft (COD-02). The parts can be planned again after a new scan or with another window; answered parts stay. An import of C1, a description and every other task is still one request.
- Non-Technical Notes:
  - The CLI does not split an import: `dp bmo run` and `dp scan --prompt` say when the app can.
  - A part sees its own material only, so it can miss a link to another part. Two parts can propose one thing under two names; dp says so when they share a code path and otherwise cannot know. An answered part whose candidates all left the scan keeps its answer and cannot be asked again; what belongs to no candidate gets a part of its own when no answered part had it.
  - Not built: rounds (Wave 20), digests (Wave 22).
  - More parts mean more confirmations; digests are one more store to keep current.

### COD - 14 - dp's own docs answer questions about dp, and dp context prints a pack

- Decision: dp's own documents and its command help are a corpus that a person can search without a model: `dp help`, the help card's search and `dp find` read it. The corpus holds the README, the planned-change how-to, the security-model part of the contributing guide, the changelog, the decisions file (each `##` and `###` part is a section), the command help and the help card's hints. Planned features, open questions, the wave reviews and the book notes are left out. "Ask about dp" answers from the top sections with an LLM, and every statement must cite a section it was given.
- Why: a question such as "how do I apply a draft" should get the answer from dp's own text, with no model and no network; an LLM answer about dp must cite what it read, and planned work or open questions in the corpus would present plans as facts.
- Technical Notes:
  - `src/assistant/help.ts` builds the sections `{id, file, heading, text}`; a decision section's id is `docs/decisions.md#<slug>`, a command's `cli#dp-<command>`, a hint's `ui#<hint id>` (from `src/shared/helpHints.ts`, which the card and the corpus both read). `npm run build` writes `dist/help/corpus.json` (`src/helpBuild.ts`); from source the corpus is built in memory.
  - `src/core/wordIndex.ts` is a BM25 index (k1 1.2, b 0.75); ties are ordered by id, and the ranking reads no file and makes no network call. `find` (`src/assistant/commands.ts`) indexes names, descriptions, technologies, notes, sticky notes, decisions, comment threads, roles and permissions, and the help sections; `helpSnippet.ts` cuts a help section to the line with a query word.
  - BMO's commands `find`, `help`, `show` (what `dp context` prints), `notes`, `decisions about` and `where` need no LLM; their results are computed and carry no BMO label. `src/assistant/contextText.ts` writes a context pack as Markdown or JSON (`dp context <target>`, `GET /api/context`) with the same redaction, file gate, visibility rule and comment rules as a run, and no system text. `--for review` uses the challenge pack of the element's diagram (else its parent's, else the landscape), or for a relationship the deepest diagram that draws its line; `--for code` adds code to the explain pack.
  - Routes are GET only: `/api/find`, `/api/context`, `/api/help/search` (it needs no project, so a hub answers it), `/api/bmo/command`, and the code routes `GET /api/code/search` and `GET /api/code/key` (Wave 5a, COD-06, COD-15; they live in `routes/code.ts`). On a hub without a project, `find` and the commands need one; the help search does not.
  - `where <name>` is a command too (`runWhere`, `commands.ts`): the files of the code that hold a name, each with its lines and its tier, computed through the file gate of COD-06. `dp find <name> --code [--scope ID] [--limit N] [--json]` is the same search from the command line: it searches the code folder only (no model, notes or docs), and exits 1 when no file holds the name.
  - The text output of `dp find`, `dp help`, `dp context`, `dp bmo run` and `dp check` shows control characters, C1 characters, U+2028, U+2029 and direction marks as spaces (`terminalSafe` and `terminalLine`, `src/core/util.ts`), because the text can come from a model, the code or a hand-edited file and a terminal would act on it; `--json` output is exact (COD-03).
  - CLI: `dp find <words...>` (exit 0 found, 1 none; from the CLI it reads the project's reference notes only, not the hub's), `dp help [words...]` (no project needed; an exact command name prints that command's help), `dp context <target>` (exit 0; 1 for an unknown or ambiguous target; 2 with no model).
  - The help task (`help@4`) puts the top six sections for the question in data blocks; its answer cites `doc:<section id>`, and `citations.ts` checks each cite against the sections that were sent (COD-10). Its evaluation cases are in `demo/bmo-eval/cases/help/` and run on a frozen copy, `demo/bmo-eval/help-corpus.json`, which is refreshed on purpose by `scripts/make-help-corpus.ts`, so a change to the docs does not change the scores by itself.
- Non-Technical Notes:
  - A search matches words; it does not understand the question. Only "Ask about dp" reads a section for meaning, and it needs an LLM.
  - The corpus is what dp says about itself in the version shipped. The changelog lists only built work, so a planned feature is never found as if it existed.
  - Not built: a help-only search on a hub page without a project for `find` (the help search already works there).

### COD - 16 - Local model runtimes are supported, and each model has one context window

- Decision: dp runs BMO on Ollama and on a server that speaks the OpenAI chat API, with no GPU code of its own. It keeps one context window per model, which limits what a run may send.
- Why: people who keep their text on their own machines need to know whether it fits and where the model runs, and a runtime that cuts a prompt without saying so gives answers about material it did not read.
- Technical Notes:
  - `src/assistant/contextWindow.ts` (pure). The window is the first of: typed (`contextWindows` in `.dp/bmo.json`, 1,024 to 10,000,000 tokens, at most 50 entries, keyed `<provider>/<model>`, `handoff` or `command/<hash of the arguments>`); reported by Ollama (`/api/show`); dp's table of known Claude API and OpenAI model ids (`KNOWN_WINDOWS`, updated by hand); else "limit not set". The last two apply to a direct run only. A prompt written for the person's own agent or chat app (the Import page, `dp scan --prompt`, a handoff from the sheet) uses the `handoff` window whatever the backend is, so the settings page has a field for it and the CLI `--handoff-window`.
  - With a window (`limitsFor`): the reply gets the lowest of the task's cap, the settings' `maxOutputTokens` (direct only), the model's published output cap (from the table) and a quarter of the window. A tenth of the window is spare, because dp's estimate is bytes ÷ 4. The rest is the input limit. dp fills up to the smaller of the run budget and that limit and drops optional items first. Code excerpts are cut to the room the window leaves for code, and the first object a question names always goes in; `propose-key-code` and `resolve-imports` are refused when no code fits in the window (code left out for the intake's own code budget is only said in the manifest). An import digest is built again, at most three passes in all. A prompt still over the limit is refused (COD-08), and a chat question can be split into turns instead (COD-09), an import of C2 or C3 or a label list into parts (COD-13, which also offers parts when material would be left out or the answer would be longer than the reply limit); the preview carries the refusal's own text (`tooLarge`). Without a window, limits and preview hashes are unchanged.
  - The window's size, the reply and input limits and the keep-alive are part of the preview hash when set, are shown before a run and are kept in the run log.
  - Ollama: `truncate: false` and `shift: false`, so a prompt that is too long is an error and is not cut; `num_ctx` follows the estimate and never goes over the window; one retry with twice the `num_ctx` when it was too small; `keep_alive` from `keepAliveSeconds` (0 to 86,400), when set.
  - An answer from Ollama or an `openai-compatible` server is refused when the server reports that it read less than half of the estimated prompt. A server's "too long" reply is told as such, with a lower window suggested; a turn of a stored conversation stays open and shows it.
  - Provider `openai-compatible`: the address and the model are required, and a `/v1` at the end is accepted. A server on this computer needs no key. Another host needs `allowCustomEndpoint`, https and a credential named in the settings; dp never picks a key for an address a person typed. The server's error texts are never repeated. Choosing another provider removes the address, `allowCustomEndpoint` and the named credential from the settings, for every provider.
  - `POST /api/bmo/runtime` (`bmo.settings`) and `dp bmo status --runtime` (`src/assistant/localRuntime.ts`): the reported window, whether the model is loaded and the share on the GPU, as Ollama reports it. Only the model's name is sent, no model is loaded, and no call is made while "Use an LLM" is off.
- Non-Technical Notes:
  - Only Ollama reports a window or a GPU share; for another server a person types the window. The GPU share can be reported too low.
  - The estimate is approximate and can be about 30% low. A small window can leave an import with very little of the code in its prompt.

# RUN - Runtime and System Testing

## Sample data

### RUN - 01 - Sample data on relationships, connector stages and flow steps

- Decision: a relationship and each stage of a connector can hold one short sample of its data and its format; a stage's sample is the data leaving that stage. A flow step can hold its own sample, because one relationship can carry different data in different flows. A sample is at most 1,000 characters.
- Why: a name says what happens and a sample shows it; kept in the model, samples are versioned, diffed and reviewed with the architecture, and work offline; one short object makes the point.
- Technical Notes:
  - `dp.example` and `dp.format` (relationships and stages, `modelEdits.ts`: `cleanSample`, `storedSamples`; the cap `SAMPLE_MAX` and the message are in `src/shared/samples.ts`); `dp.stepData` on a flow's view (`flows.ts`). Contracts (Wave 13) build on samples, stages and step samples.
  - Clicking a line shows its samples in order; for two neighbouring JSON-object samples the top-level fields added, removed or changed are marked.
  - Only a new or changed sample is refused (422, "too long: 1,000 characters at most (yours is N)"). A stored text may come back as often as it is stored, so an older long sample never blocks another edit (every stage and flow-step sample is sent again on each edit) and cannot be copied into a new place. The sample fields keep a refused text and show the message.
  - "Save as example" in System Testing refuses a body that is too long, with the same message, instead of cutting it.
  - `dp check` warns, naming the object and the length, for an older sample that is longer; it changes nothing on disk.
- Non-Technical Notes:
  - A sample is written by a person or BMO, or saved from a call seen in System Testing; it is not checked against real data. Samples are in git, so whoever writes one removes real personal data.

### RUN - 02 - Observed data stays masked

- Decision: wherever dp shows data seen in a running system (System Testing calls and trace attributes), values of fields whose names look like secrets or personal financial data are shown as "•••". Real values stay in server memory and are never written to disk.
- Why: observed data can be saved into the model, which is in git, so masked by default is the safe choice.
- Technical Notes:
  - One name pattern, `SECRET_FIELD` in `src/shared/secretFields.ts` (passwords, secrets, tokens, API keys, authorization, cookies, sessions, card numbers, CVV and CVC, PIN, SSN, IBAN), applied by the server at every depth of a JSON or form body, in the query, and to the headers `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie` and `X-Api-Key`.
  - An edit that leaves "•••" in place keeps the hidden value; "•••" anywhere else is refused, so a hidden value cannot move to another field (`mergeMasked`, `core/testing.ts`).
- Non-Technical Notes:
  - Masking goes by field name: a secret under an ordinary name, or inside a plain-text body, is shown. A masked test value (a test IBAN) cannot be seen in dp.

## System Testing

### RUN - 03 - Trace files are read from a folder and laid over the model

- Decision: basic trace support is in 1.0.0. dp reads OpenTelemetry trace files (OTLP JSON) from one folder and draws one trace over the diagram: spans matched to elements, hops matched to relationships, and hops the model lacks shown as differences between the system and the model. The trace view is part of System Testing's screens, with a trace picker in the testing strip. Detailed trace analysis is a planned feature ([planned_features.md](planned_features.md), "Detailed trace analysis").
- Why: the model shows every possible path, a trace shows what one real request did; files keep dp local and offline, and matching by code path reuses the code mapping.
- Technical Notes:
  - `core/traces.ts`; `dp serve --traces <folder>` (default `<project>/traces`); files are re-read when they change; the newest 2,000 traces from the last 20 MB of each file are kept. `GET /api/traces` and `GET /api/traces/:id` change nothing.
  - `dp.element` is dp's own attribute: a person sets it in their own services' tracing to name an element by its ID. It is part of the public surface (`traceAttributes` in `tests/fixtures/surface.json`) and kept stable like a `dp.*` model key, because renaming it would silently stop matching spans that people already emit. The standard OpenTelemetry attributes dp reads (`service.name`, `peer.service`, `code.filepath`) are not dp's to promise.
  - A span matches an element by its `dp.element` attribute, then by its code file against code paths (the element that lists the file first), then by its parent span's element in the same service, then by `service.name` against `dp.otel.service`, the id or the name.
- Non-Technical Notes:
  - A trace is as fresh as its file: nothing is collected live. Matching by file assumes a component's first code path is its main file. The demo has a sample trace.

### RUN - 06 - System Testing: basic testing of calls between services, on the diagram

- Decision: System Testing is on in 1.0.0: people with `testing` open intercept points on the diagram's lines: local ports that forward a service's HTTP calls to their target, so each call can be watched, paused at a breakpoint, changed, dropped, answered by hand or sent again. It tests the calls between services; dp does not step through a service's code. The trace view (RUN-03) is part of System Testing's screens.
- Why: architects test flows and pipelines where the architecture is drawn, with real data, and can change that data before the next part receives it.
- Technical Notes:
  - `core/testing.ts` (rules, no server imports), `server/interceptProxy.ts`, `server/testSession.ts`, `routes/testing.ts`, `ui/src/testing/`. One point per calling service and target address; a call goes to the relationship whose `dp.endpoints` match, else it is flagged with an endpoint to add. Breakpoints sit on a line, a box, a flow step or a pipeline stage.
  - Guards: a paused call goes on unchanged after 120 seconds (10 to 600); at most 50 are paused at once by default (a setting); all go on when no testing page has been open for 30 seconds, or when dp stops. The run log keeps about the newest 1,000 calls and 32 MB of bodies, in memory only; an optional log file holds only time, method, path, status, relationship and duration, never a body. Bodies over 1 MB, event streams and WebSocket upgrades pass through unpaused, and the log says why.
  - Main model only, shown read-only while testing; every testing route refuses a browser that is not on this machine; one session per project, shared by everyone who tests there, which shows who paused, changed or released a call when sign-in is on.
  - "Send this call to BMO" puts the masked call into a previewed prompt, labelled "observed, masked by field name only".
  - Not built ([Wave 29](waves/wave-29-system-testing-basic.md)): the cap of 50 as a setting, the 30 seconds and the 1,000 calls (today 20, 10 seconds and 200), the log file, the reason a call was not paused, who acted on a call, "Send this call to BMO".
- Non-Technical Notes:
  - A flow is the plan and System Testing the run; the UI never calls it "debug". `dp serve --demo` also starts the five small demo services, so it can be tried at once.
  - A change, a hand-written reply or a resend has real effects in the target. A call held past the caller's own timeout fails at the caller.
  - The flow on screen follows the paused call and marks its steps live, watched or not live; an observed body can be saved, masked, as the relationship's sample. Testing a draft's endpoints (targets still read from main) and recording a flow from a run are planned.

### RUN - 07 - Where something runs, and where a point may forward

- Decision: an element may carry the address it runs at (`dp.run.url`: http or https, host and port, no path); a relationship's target is its destination's address, or that of the nearest parent that has one. An intercept point forwards only to that address, read from the main model.
- Why: a point must know where to forward, and one address per running thing avoids repeating it on every line; reading it from main only means a draft cannot redirect live traffic.
- Technical Notes:
  - `runUrlOf` in `modelEdits.ts` (the older `dp.ui.url` is read when the new key is absent; saving writes the new key); `checkTarget` in `core/testing.ts`.
  - The target must be this machine unless its host was named at start with `--allow-target-host`; link-local and cloud metadata addresses are always refused. A point answers only requests addressed to itself and never forwards dp's session cookie.
- Non-Technical Notes:
  - The address is in git and the same for everyone, so use a local or test address; there is one address per element (no per-environment or per-person value). Whoever holds `edit` decides where points forward.
