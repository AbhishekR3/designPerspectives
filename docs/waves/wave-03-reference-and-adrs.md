# Wave 03: Reference library and ADRs

|                 |                                                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Owner answers applied (the page stays "Decisions", plus references to local files). Ready to run after Wave 2 (2a). Uploads are in [Wave 16](wave-16-attachments.md) |
| **Branch**      | `feat/w03-reference-and-adrs`, from `main` after Wave 2 is merged                                                                                                    |
| **Size**        | M                                                                                                                                                                    |
| **Release**     | 0.9.0 (with Waves 16, 4, 27, 32a, 34)                                                                                                                                |
| **Depends on**  | Wave 2a (the Markdown renderer) and [Wave 26](wave-26-permissions-and-roles.md) (the permission names)                                                               |
| **Owner items** | 4, 13 ([README.md](README.md#where-each-item-went))                                                                                                                  |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

The owner keeps a curated **reference library**: Markdown write-ups of patterns and anti-patterns that architects fall into (Entity Trap, Big Ball of Mud and so on). In the UI the page is called "Reference notes", the owner's own words. Everyone who can open the project reads it, people with the `reference` permission edit it, and later checks link to it: rules in Wave 8, BMO's review in Wave 11.

Decision records stay on the **Decisions** page (architecture decision records, ADRs). Each can carry links to web pages, to files in the repository, and to a file on the reader's own computer, so nothing needs copying. Uploaded images and files are [Wave 16](wave-16-attachments.md).

## Owner requests covered

> - I want to have a reference notes section that is curated by me that can help software architects such as a list of patterns and anti-patterns software architects fall into
> - Have a section called ADR Architectural Decision Records so the architect can keep things in mind. And each decision can have a way to attach files or info to it

## What exists today [Fact]

**The library**

- No reference library exists.
- The book notes name anti-patterns and patterns with page numbers (`docs/notes/fundamentals-of-software-architecture-richards-ford.md`). Some, with their lines in that file:

  | Line     | Name                          |
  | -------- | ----------------------------- |
  | :35      | Frozen Caveman                |
  | :39      | Bottleneck Trap               |
  | :49      | Distributed Monolith          |
  | :87      | Ivory Tower                   |
  | :138     | Entity Trap                   |
  | :158     | Big Ball of Mud               |
  | :188     | Architecture Sinkhole         |
  | :198-202 | Chatty modules and over-reuse |
  | :253     | Shared entity library         |
  | :269-277 | Poison event, Swarm of Gnats  |
  | :324     | Accidental SOA                |
  | :344     | Grains of Sand                |
  | :368-375 | Patterns                      |

- Precedents for files kept beside the model, each with a store, routes and UI:
  - `architecture/comments/<threadId>.json` (REC-01): `src/core/comments.ts`, `src/server/routes/comments.ts`;
  - `architecture/checklist/<itemId>.json` (REC-05): `src/core/checklist.ts`, starter lists `STARTERS` at `:85-134`, `addStarter` at `:351-375`.
- Hub-wide sharing exists for the catalog (HUB-06): `src/server/hub.ts`, `src/server/routes/hub.ts`, `ui/src/pages/CatalogPage.tsx`.
- Hub page plumbing: `ui/src/Router.tsx:17-24`, `ui/src/pages/Shell.tsx:16`, `:34-38`, `:63-67`.

**Permissions**

- Permissions are per project ([Wave 26](wave-26-permissions-and-roles.md)): the permission table and `ROUTE_RULES` live in `src/server/auth.ts`; a route without a rule fails a test and is refused unless the person holds `people.manage`.
- The checklist has its own permission, `checklist`.

**Decisions (REC-04)**

- `src/core/decisions.ts` has:

  | Lines               | What                 |
  | ------------------- | -------------------- |
  | `:1-36`, `:173-207` | Front-matter grammar |
  | `:59-72`            | `META` keys          |
  | `:225-309`          | Sections             |
  | `:314-350`          | `serializeDecision`  |
  | `:55`               | `DECISION_FILE_RE`   |
  | `:626-649`          | Renumbering on apply |

  Unknown keys and sections are kept in `extraMeta` and `extra`.

- In the UI, prose is shown as plain text (`ui/src/pages/DecisionsPage.tsx:351-353`). The editor warns on text that looks like a secret (`DecisionEditor.tsx:21`).
- Routes: `src/server/routes/decisions.ts:21-51`.
- The diff compares field by field (`DECISION_FIELDS`, `src/core/diff.ts:80-98`).
- The toolbar label is "Decisions" (`ui/src/App.tsx:946-950`), and so is the tab title (`:357`).
- Drafts copy the whole decisions folder into the draft and its base (`src/core/drafts.ts:208-212`).

**Request limits**

- Request bodies must be JSON and under 5 MB (`src/server/requestProtection.ts:12`, `:94-102`). This is also the cross-site defence.
- `dp.links` already holds `{label, url}` lists on elements, with no URL scheme check (`modelEdits.ts:956-961`). Validators exist that could be reused: `checkServiceUrl` and `cleanRunUrl` (`src/core/hosts.ts:33-51`, `modelEdits.ts:119-132`).

## Design

1. **Library store** (`src/core/reference.ts`, new).
   - Markdown files: `architecture/reference/<slug>.md` per project, and `<hub>/reference/<slug>.md` in a hub (★Q3.1).
   - The front matter reuses the decisions grammar style. Keys:
     - `kind`: pattern, anti-pattern, principle, checklist or note;
     - `tags`, `characteristics`, `rules` and `sources`;
     - `check` (true or false): whether the entry is pre-selected for BMO's review.
   - Sections follow Q3.3: Summary, Signs to look for, Why it hurts / helps, What to do instead, Example, My notes.
   - Precedence: a project entry overrides a hub entry with the same slug, and the UI says so.
   - Kept beside the model: no drafts, no undo. Byte-stable round trip.
2. **Permissions.** A new `reference` permission, held by the Architect preset. Everyone who can open the project reads. Each POST, PUT or DELETE route under `/api/reference*` gets a `ROUTE_RULES` entry for `reference`; a hub-wide entry needs `hub.admin`.
3. **UI.**
   - A Reference notes page (`p=reference`) in a project, and a hub page `#/reference` (Router and Shell).
   - Filter by kind, search, and an editor (Markdown, using the Wave 2 renderer).
   - "Add starter entries": opt-in, de-duplicated by slug, like the checklist starters.
4. **Starter set** (★Q3.2). About 10 anti-patterns and 5 patterns, written in our own words, with book and page references.
   - Kept in code, like `STARTERS`.
   - An Opus subagent checks that nothing copies the books.
5. **The Decisions page keeps its name** (★Q3.4, the owner: "leave it as the Decisions page").
   - The toolbar label and the page title stay "Decisions".
   - Searching for "ADR" or "architecture decision record" finds the page. The help card and the README say "Decisions (architecture decision records, ADRs)".
   - File paths, CLI and API names stay as they are.
6. **Links in decisions** (★Q3.5 option 1).
   - A `## Links` section, one per line:
     - `- [title](https://…) — note` for web pages;
     - `- [title](code:path/to/file#L10-L20) — note` for repository files;
     - `- [title](local:~/specs/design.pdf) — note` for a file on the reader's own computer (★Q3.5).
   - It is parsed into a `links` field, which gets a diff label and merges field by field.
   - Checks:
     - web links must be http or https;
     - repository paths must stay inside the code root and obey the hidden-path rule (SEC-02);
     - a `local:` path is text only: an absolute path or one starting with `~/`, at most 500 characters, no control characters. dp never reads, copies or uploads it.
   - Display: web links open in a new tab with `rel="noopener noreferrer"`; repository paths open the file in dp (original, read-only; Wave 16 adds the labelled compare view); a `local:` path shows its file name and a Copy path button. **Opening it in the default app with one click is built in [Wave 16](wave-16-attachments.md)** (SEC-03), not here, because it needs its own security review.
   - The `local:` link text goes to BMO as part of the decision (the path text only). BMO reads the file itself only when the person picks that one file for one run (text, masked, previewed and hashed); the picking path is built with [Wave 16](wave-16-attachments.md).
   - A link whose label differs from its path always shows the path beside the label.
   - `dp check` gives an info line (not a warning) when a `local:` file does not exist on the machine running the check.
   - **Trade-off:** a path in git only helps on that machine, and shows a user name unless written with `~/`. Teammates see a path that may not exist on their machine.
7. **Decision prose** is rendered with the Wave 2 Markdown renderer.
8. **An optional `## Compliance` section** (Q3.6), which can name a Wave 8 rule id later.
9. **Decision files (REC-04).**
   - File names stay `NNNN-slug.md`; the topic is a tag, not part of the name.
   - **Topic filter** on the Decisions page: by tags and by the objects a decision affects.
   - **`#` lines in the front matter are kept** and written back on every rewrite (byte-for-byte round trip).
   - **Numbers are allocated across main and every open draft**, so two drafts do not take the same number. On apply, the dialog and the result show a renumbering ("0007 became 0009"), and the change list shows it.
   - **`decision.propose`:** a person who holds it can file or withdraw their own _proposed_ decision on main without a draft (a route rule plus a status guard: only status `proposed`, only the author's own). Accepting, changing or deleting a decision still goes through `edit` or a draft.
   - **Triggers** (the conditions that make a decision "need a look") are ticked by people for 1.0.0. Typed triggers after Waves 7 and 8 are a planned feature.
   - **Assumptions** stay checklist items that decisions cite (N14 below).
10. **Statuses stay** as they are.
11. **Uploads are not in this wave.** [Wave 16](wave-16-attachments.md) builds them, and offers "Reference a file on this computer" (the `local:` kind above) beside "Upload" wherever one can attach. The design lines below are the starting point it uses.

- Sent as base64 inside JSON on their own route, with their own body cap.
- Stored in a content-addressed `architecture/attachments/<sha256>.<ext>`, outside `decisions/` so drafts never copy them.
- A `## Attachments` section lists name, hash and size.
- Downloads only: `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, a CSP sandbox. SVG and HTML are never shown inline.
- An allowlist of file types. Never sent to BMO. Left out of the static export unless the owner chooses otherwise.
- `dp check` warns about files no decision references.

## Determinism

| Output                 | Class                                              |
| ---------------------- | -------------------------------------------------- |
| Library, links, checks | computed                                           |
| Starter entries        | written by us and reviewed; the owner curates them |

## Owner answers

The owner answered Part A and Q3.1 to Q3.5 ([the questions section below](#questions-options-and-answers)). Q3.6 was left blank, so it uses its recommendation.

- **Q3.1:** the owner asked "What is a library?". It is the reference library of pattern and anti-pattern write-ups (see Goal); the page is called "Reference notes". The recommendation stands: option 4. Per project in `architecture/reference/` and hub-wide in `<hub>/reference/`; a project entry overrides a hub entry with the same name; people with `reference` edit, everyone who can open the project reads; a decision entry adds it to CLAUDE.md's list of files outside the workspace.
- **Q3.2:** yes for now; an opt-in starter set of about 10 anti-patterns and 5 patterns, in our own words, with book and page references; an Opus subagent checks that no text is copied. The owner reviews the starter entries as the closing step of this wave.
- **Q3.3:** the entry template as proposed (the owner said "whatever you think is best").
- **Q3.4:** the page stays "Decisions" (option 2). Search for "ADR" finds it.
- **Q3.5:** links in decisions here, files in [Wave 16](wave-16-attachments.md) (which also covers diagrams, notes and comments), and a reference to a file on the owner's own computer so nothing is duplicated (the `local:` link kind). The owner also wants a click to open it in the system's default app; that is Wave 16's item 12 (SEC-03). Splitting files out keeps this wave at M and gives the security work its own review.
- **Q3.6:** yes, an optional Compliance section that can name a rule.

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### ★Q3.1 Where does the library live, and who edits it?

**Analysis**

- The library isn't data about one object, so the `dp.*` rule doesn't fit. It is like the comments (REC-01) and checklist (REC-05) files.
- Hubs already share a catalog across projects (HUB-06).

**Options**

1. Per project, in `architecture/reference/`.
2. Hub-wide, in `<hub>/reference/`.
3. Per person, outside git.
4. Both 1 and 2, with a rule for which entry wins.

**Recommended.** Option 4.

- **Entries:** Markdown files with a small header.
- **Which wins:** a project entry overrides a hub entry with the same name.
- **Kept beside the model:** no drafts and no undo, like the checklist.
- **Who edits:** people with the new `reference` permission. Everyone who can open the project can read it.
- **A decision entry** adds it to CLAUDE.md's list of files outside the workspace.

**Owner's thinking:** What is a library?

**Applied.** The word was unclear, so here it is in plain words.

- **"The library" is the reference library:** your curated set of write-ups on patterns and anti-patterns that architects fall into (Entity Trap, Big Ball of Mud, and so on). It is what you asked for as "a reference notes section curated by me". Each entry is one Markdown page inside dp: a summary, signs to look for, why it hurts, what to do instead. It is a small built-in wiki that everyone can read and people with `reference` edit.
- **"Where does it live" means which folder the entry files are in, and who may edit them:**
  1. Per project, in `architecture/reference/`. It travels with the project's git repository.
  2. Per hub, shared by every project on a hub.
  3. Per person, outside git.
  4. Both 1 and 2, where a project entry beats a hub entry of the same name.
- **No change to the plan.** Option 4 still holds, since the question was about the word and not about the options. Tell me if the explanation changes your mind.
- **The label:** I'll call the page "Reference notes", your own words, and not "library".

### ★Q3.2 Should dp ship starter entries?

**Analysis** [Fact]. The book notes name many anti-patterns and patterns, with page numbers (`docs/notes/fundamentals-of-software-architecture-richards-ford.md`):

- Entity Trap (:138);
- Architecture Sinkhole (:188);
- Big Ball of Mud (:158);
- one shared entity library (:253);
- Swarm of Gnats (:277);
- Accidental SOA (:324);
- Grains of Sand (:344).

**Recommended**

- An opt-in starter set of about 10 anti-patterns and 5 patterns, written in our own words, with book and page references.
- No copied text. An Opus subagent checks for that.
- You then curate: edit, delete, add.
- The alternative is to start empty.

**Owner's thinking:** Yes, that works for now, but I want to review these later.

**Applied.** As recommended: an opt-in starter set of about 10 anti-patterns and 5 patterns, in our own words, with book and page references, and an Opus copy check. The owner's review of the starter entries is a closing step of this wave.

### Q3.3 The entry template

**Proposed**

- **Header:**
  - kind: pattern, anti-pattern, principle, checklist or note;
  - tags;
  - the characteristics it affects;
  - related rule ids (Wave 8);
  - sources (book and page);
  - "check by default" (pre-selected for BMO's review).
- **Sections:** Summary · Signs to look for · Why it hurts (or why it helps) · What to do instead · Example · My notes.
- "Signs to look for" is what Wave 8's detectors and Wave 11's BMO review use.

**Owner's thinking:** Do whatever you think is best.

**Applied.** As proposed.

### ★Q3.4 Should the section be called "ADRs"?

**Analysis** [Fact]

- The toolbar button and the page are called "Decisions" (`ui/src/App.tsx:946-950`, `:357`).
- The files are `architecture/decisions/NNNN-slug.md` (REC-04). The CLI and the API say "decisions".
- You asked for "a section called ADR Architectural Decision Records".

**Options**

1. Label the button "ADRs" and the page "Architecture decision records (ADRs)". Keep the paths.
2. Keep "Decisions", and make a search for "ADR" find it.

"ADR" is architect jargon, and not everyone who reads decisions knows it.

**Recommended.** Option 1. It is what you asked for, and the people who write decisions are architects.

**Owner's thinking:** Leave it as the Decisions page.

**Applied.** Option 2. The button and the page stay "Decisions". Searching for "ADR" or "architecture decision record" finds the page. The help card and the README say "Decisions (architecture decision records, ADRs)", and paths and API names stay. The vision's feature G ("an ADR page") is the Decisions page.

### ★Q3.5 Attachments: links, or files too?

**Analysis** [Fact]

- **A decision can hold neither links nor files today.** Its prose shows as plain text (`ui/src/pages/DecisionsPage.tsx:351-353`).
- **Drafts copy the whole decisions folder,** into the draft and into its base (`src/core/drafts.ts:208-212`). A file kept there would be stored three times per draft.
- **A request body must be JSON under 5 MB** (`src/server/requestProtection.ts:12`, `:94-102`). That rule also stops other websites sending requests to dp.
- **Secrets:** a decision holding a secret is refused (COD-03), and binary files can't be scanned for secrets.
- **The static export** leaves attached files out by default ([Wave 21](wave-21-static-export.md)).

**Options**

1. **Links now.** A Links section with web links (http and https only) and repository paths. Paths are checked against the code root and the hidden-path rule (SEC-02).
2. **Files as well.**
   - Uploaded as base64 inside JSON, into a shared `architecture/attachments/` folder named by content. It sits outside `decisions/`, so drafts don't copy it.
   - A size cap and a list of allowed types.
   - Download only: SVG and HTML are never shown in the page.
   - Never sent to BMO.

**Recommended.** Option 1 now, option 2 later if links aren't enough. Your thinking could say what you expect to attach (whiteboard photos, PDFs, spreadsheets).

**Owner's thinking:** Options 1 and 2, but also allow users to just reference another file on their local machine, so they don't need duplicates.

**Applied.** Both options, plus a third way to attach.

- **Links:** built in Wave 3, as planned.
- **Files:** built in [Wave 16](wave-16-attachments.md), as planned (up to 10 MB, people with the `attach` permission, stored in the project).
- **New: a reference to a file on your own computer,** so a large file need not be copied into the project.
  - It is a `local:` link kind that holds a path (`~/specs/design.pdf` or an absolute path).
  - dp stores the path text only. It never reads, copies or uploads the file. BMO reads it only when the person picks that one file for one run.
  - It shows the file name and a Copy path button.
  - `dp check` gives an info line if the file does not exist on the machine running the check.
  - Wave 3 builds the link kind for decisions. Wave 16 adds "Reference a file on this computer" beside "Upload" wherever you can attach.
- **Opening it (follow-up):** you asked that a click open the file in the system's default app, such as a PDF in Acrobat or a spreadsheet in Excel. Yes, in [Wave 16](wave-16-attachments.md) (SEC-03), with limits.
  - A web page cannot open `file:` links [Training], so dp's server asks the operating system to open it, the way the CLI already opens the browser (`src/cli.ts:57-60`).
  - **The danger:** a decision from a cloned repository could point at a program or script, and "open" would start it. So:
    - only a list of document and image types opens (a person with `people.manage` can add types per project). A built-in never list (programs, scripts, shortcuts, `.app` bundles, `.html`, `.svg` and macro-enabled Office files) cannot be overridden;
    - the path is resolved first, symlinks included, and the real file's type is checked;
    - one click opens it, with no dialog; a link whose label differs from its path always shows the path beside the label;
    - it works only on a server running on your own machine. On a hub or remote server the button is Copy path, because "open" would open the file on the server's computer;
    - the opener is `open` on macOS and `xdg-open` on Linux (dp supports macOS and Linux only);
    - the same cross-site rule as uploads applies.
- **Trade-off:** a path in git is only useful on that machine. It shows your user name unless written as `~/`. Teammates see a path they cannot open.

### Q3.6 A "Compliance" section in decisions

**Proposed.** The book's ADR template has a Compliance section: how the decision is checked, by hand or by an automated test (notes `fundamentals…md:386`). In dp it would be an optional section that can name a rule from Wave 8.

**Recommended.** Yes.

## Stop and ask if

- ★Q3.1 asks for a per-person library outside git.
- Opening a `local:` file is wanted in this wave rather than Wave 16. It needs a security review first.
- `decision.propose` would let a person change a decision that is not their own proposed one.

## Steps and agents

| #   | Step                                                                                                                                                                                      | Agent · model                                                         | Files                                                                                                                                                                                                                                  | Done when                                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Re-anchor                                                                                                                                                                                 | Explore · Haiku                                                       | The files above                                                                                                                                                                                                                        | Anchors confirmed                                                                                                                                                        |
| 2   | Library store, routes, permission                                                                                                                                                         | general-purpose · Sonnet                                              | `src/core/reference.ts` (new), `src/server/routes/reference.ts` (new), `src/server/auth.ts`, `src/server/app.ts`, `src/server/hub.ts`                                                                                                  | Round trip byte-stable; precedence works; a person without `reference` is refused edits                                                                                  |
| 3   | Reference pages                                                                                                                                                                           | general-purpose · Sonnet                                              | `ui/src/pages/ReferencePage.tsx` (new), `Router.tsx`, `Shell.tsx`, `App.tsx`, `useNavigation.ts`                                                                                                                                       | Project and hub pages work by keyboard                                                                                                                                   |
| 4   | Starter entries                                                                                                                                                                           | general-purpose · Sonnet; then a copy check by general-purpose · Opus | `src/core/referenceStarters.ts` (new)                                                                                                                                                                                                  | About 15 entries; the Opus check finds no copied text                                                                                                                    |
| 5   | Search for "ADR", links (web, `code:`, `local:`), prose rendering, Compliance, topic filter, `#` lines kept, number allocation across drafts and the renumber display, `decision.propose` | general-purpose · Sonnet                                              | `decisions.ts`, `diff.ts`, `drafts.ts`, `src/server/routes/decisions.ts`, `DecisionsPage.tsx`, `DecisionEditor.tsx`, `App.tsx`, the search box and help card                                                                           | Links parse and serialize byte-identically; `#` lines survive a rewrite; unsafe links are refused; "ADR" finds the Decisions page; two drafts never take the same number |
| 6   | _(Uploads moved to Wave 16)_                                                                                                                                                              | —                                                                     | —                                                                                                                                                                                                                                      | —                                                                                                                                                                        |
| 7   | Tests by another agent                                                                                                                                                                    | general-purpose · Sonnet                                              | `tests/unit/`, `tests/browser/`                                                                                                                                                                                                        | Tests as listed below                                                                                                                                                    |
| 8   | Docs                                                                                                                                                                                      | general-purpose · Haiku                                               | decisions.md, the review file (notes for the release entry, not the CHANGELOG), CLAUDE.md (the list of files kept outside the workspace), README, the demo (the starter entries and one decision with web, `code:` and `local:` links) | All docs updated                                                                                                                                                         |
| 9   | Review                                                                                                                                                                                    | main session                                                          | —                                                                                                                                                                                                                                      | `/code-review` (high) and `/security-review` findings fixed                                                                                                              |

## Required in this wave

- **Routes.** `ROUTE_RULES` entries for every reference route.
- **Hub.** The hub-wide library and the precedence rule. Project entries follow the project's permissions; hub-wide entries need `hub.admin`.
- **Read-only mode.** No library edits.
- **Model data.** The library is outside the model, so it needs no units. The decisions' `links` field needs `DECISION_FIELDS`, diff labels and merge.
- **Static export.** It includes the library, read-only. Attachments are Wave 16's concern.
- **CLAUDE.md** adds `architecture/reference/` to the files kept outside the workspace, next to the comments and checklist files.

## Tests

- **Library store**
  - Parse and serialize round trip.
  - A malformed entry gives a clear error.
  - Precedence between project and hub.
  - Starter entries de-duplicate by slug.
- **Permissions:** a person without `reference` is refused edits; anyone who can open the project reads. A person with `decision.propose` can file and withdraw their own proposed decision on main, and is refused anything else.
- **Decisions:** topic filter by tags and affects; `#` lines survive a rewrite; numbers allocated across main and open drafts; the apply result shows "0007 became 0009".
- **Decision links**
  - These are refused: `javascript:` links, `../` escapes, hidden paths, a `local:` path that is relative or has control characters.
  - A `local:` path is stored and shown as text, and nothing reads the file (a test that the route never touches the disk for it).
  - A decision without links still round-trips byte for byte.
- **Browser**
  - Add and edit a library entry.
  - Links in a decision can be clicked.
  - Searching for "ADR" finds the Decisions page, and its label is unchanged.

## Docs

- **New decision entry:** the library is kept beside the model with a precedence rule and edits by `reference`; links in decisions, including `local:` references; the page keeps the name "Decisions". REC-04 is edited where decisions change (topic filter, number allocation, `decision.propose`).
- **README:** the reference notes and Decisions (ADRs).
- **CLAUDE.md:** the map and the list of files outside the workspace.
- **The review file** (not the CHANGELOG, which the release change writes): the wave's entries.
- **`docs/determinism.md`:** rows for this wave.

## Assumptions (settled)

- **An assumption is a checklist item that decisions cite.** A decision cites assumption items, a "wrong" state marks one that did not hold, and "needs a look" shows on the decisions that cite it. It is built here, because the decision record and its page hold the link. The "wrong" state is a small checklist change that rides with it. Wave 6 reads that state and does not define it.
- **A click is a decision, not evidence.** A one-click confirm on an assumption is a person's decision; dp does not treat it as checked.

## Out of scope

- Linking findings to entries (Wave 8).
- BMO reading the entries (Wave 11).
- Uploads and attachments (Wave 16).
- Opening a `local:` file in the default app (Wave 16).
- A library shared per person.

## Start prompt

```
Run Wave 03 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-03-reference-and-adrs.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
