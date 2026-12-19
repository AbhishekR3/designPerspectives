# Wave 3 review: Reference library and ADRs

|                   |                                                                                                                                                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 3, Reference library and ADRs (REC-06 reference notes; decision links, Compliance, cited assumptions, `decision.propose`)                                                                                                                    |
| **Release**       | 0.9.0 (with Waves 16, 4, 27, 32a, 34)                                                                                                                                                                                                         |
| **Branch**        | `feat/w03-reference-and-adrs`                                                                                                                                                                                                                 |
| **Merge**         | PR #36, merge commit `eae9aaa`, December 19, 2026 (commits `babb3c3`, `b338386`, `f406a79`, `ce89acd`, `7d1b1d4`, `3b8721b`, `8ba96a4`, `b034286`, `c1878ac`)                                                                                                                    |
| **Size**          | planned M; built L (propose, assumptions, export rows and page search grew it)                                                                                                                                                                |
| **Real runs**     | None. No BMO task changed, and no real LLM run was made in this wave                                                                                                                                                                          |

The session stops before the merge so that the owner can review the starter entries (owner's answer, 2026-12-19).

## What was built

### Reference notes (REC-06, new)

- A curated library of patterns and anti-patterns. Each entry is a Markdown file with a summary and the owner's own notes.
- Starter entries: 15 (10 anti-patterns, 5 patterns). Written in our own words, with book and page references. Source: `src/core/referenceStarters.ts`, copied to `demo/reference/`.
- Store and rules: `src/core/reference.ts`; the front-matter grammar shared with decisions: `src/core/frontMatter.ts` (keeps `#` lines and blank lines).
- Routes (`src/server/routes/reference.ts`):
  - project: `GET /api/reference` and `GET /api/reference/:slug` (`?scope=hub|project`), `POST /api/reference`, `PUT` and `DELETE /api/reference/:slug`, `POST /api/reference/starters`, `POST /api/reference/:slug/copy-from-hub`; permission `reference` (Architect).
  - hub app only: `GET` and `POST /api/hub/reference`, `GET`, `PUT` and `DELETE /api/hub/reference/:slug`, `POST /api/hub/reference/starters`; these write with `hub.admin`.
- Pages: "Reference notes" in the toolbar (`p=reference`, `ui/src/pages/ReferencePage.tsx`); a hub page at `#/reference`, shown only in a hub.
- A project entry overrides a hub entry with the same name. "Copy to this project" copies the file as it is.
- A hub project cannot be added at `<hub>/reference`. A hub that already has a project there still opens; hub-wide notes are off and the page shows the reason.

### Decision records (REC-04)

- Links section: web links, repository files (`code:`) and files on this computer (`local:`). Source: `src/core/decisions.ts`.
- Compliance: a section of the decision.
- Assumptions cited by the decision, from the checklist.
- Markdown in the prose (`ui/src/common/Markdown.tsx`).
- Topic filter on the Decisions page: by tags and by affected objects.
- `#` lines in the front matter are kept on save.
- Numbers are allocated above main and above open drafts. On apply, the apply dialog shows the renumbering before and after (`ui/src/drafts/ApplyDialog.tsx`).
- Decision links merge per whole decision (see Differences).

### Permissions (SEC-04)

- `reference` (Architect) and `decision.propose` (Architect, Engineer) are real permissions now. There are 19 project permissions. `attach`, `commit` and `push` stay reserved.

### decision.propose (REC-04)

- `src/server/auth.ts`: `decideRoute` and `PROPOSE_ROUTES`.
- `src/server/routes/decisions.ts`: the record guard. A person with only `decision.propose` may change only their own proposed decisions. The status stays `proposed`, and only that one decision file may change.
- The `proposed-by` field is set by the server, not by the request.

### Assumptions (REC-05)

- Checklist status `wrong`, for assumptions only ("Mark wrong").
- "Cited by" on an assumption.
- A decision that cites a wrong assumption needs a look: shown on the page, on the home page and in the bell.
- "Add as assumption…" in the decision editor.

### dp check

- New info level `i` for a `local:` file that is not on this computer. It never fails.
- Warnings for `code:` links to missing files, and for cited assumptions that are not in the checklist.
- No exit code changed.

### Search

- Ctrl/Cmd+K finds pages. "ADR" finds Decisions (the label stays "Decisions").
- `dp find` and `GET /api/find` search reference notes. From the CLI, `dp find` searches project notes only.

### BMO packs

- Decision links go in as path text.
- Web links go in as origin and path only: no query, no fragment, no `user:password`.
- Compliance goes in with the decision.

### Static export (PRO-18)

- The reference library is in by default. Its notes load lazily.
- `--without library` leaves it out.
- `--without local-paths` writes only the file name, also in unparsed Links sections.
- The path guard lets through only the stored `local:` targets of parsed links.
- A record folder that is a link is not copied (`c1878ac`).
- Hub-wide notes are not exported.

### Demo

- `demo/reference/`: the 15 starter entries.
- `demo/checklist/k-0de0000001.json`: one assumption.
- Decision 0006 with web, code and local links, a Compliance section and the cited assumption.
- Tour stop 22 in `demo/README.md`.

### Docs

- Decision entries edited: REC-04, REC-05, SEC-04, COD-14, PRO-18. New entry: REC-06 (`docs/decisions.md`).
- `.claude/CLAUDE.md` (code map), `README.md`, `docs/CONTRIBUTING.md` (security model), `docs/determinism.md` (rows), `docs/planned_features.md` (A16).
- `docs/manual-test-plan.md`: MT-DRAFT-343 to 359 (already in the file, added in `8ba96a4`).

### Public surface

- `tests/fixtures/surface.json` changed on purpose (`npm run surface:update`). Why: the wave makes the two reserved permissions `reference` and `decision.propose` real and moves them to project permissions; `decision.propose` joins the Engineer preset; the reference notes routes, the hub reference routes and the copy-from-hub route are new. The `dp check` output gains `i` lines; no exit code changed.

## How it was checked

- `npm run ci` passed at the first full run, 214 s: 2221 unit, API and CLI tests and 385 browser tests.
- After the review fixes: `npm test` ran 2229 tests. `tests/TESTS.csv` went from 2140 rows on main to 2228.
- `npm run dp -- bmo eval --canned`: exit 0 (20 cases).
- New test files: `tests/unit/reference.test.ts`, `decision-links.test.ts`, `decision-propose.test.ts`, `export-library.test.ts`, `wave3-gaps.test.ts`; `tests/browser/reference.spec.ts`, `wave3-flows.spec.ts`. Additions to the checklist, `cli-check-diff`, `cli-context`, `project-removal`, decisions, drafts, auth and permissions tests, and to `decisions.spec.ts` and `export.spec.ts`.
- Starter copy check: an Opus agent compared every starter entry with the book's text (extracted locally). It rewrote 10 entries that echoed the book's wording or examples, and corrected 8 page references. Afterwards no 6-word run of our text appears in the book.
- `/code-review` (high) found 10. Nine were fixed, with tests:
  - an existing hub with a project at `reference/` failed to open;
  - an overridden hub note could not be read from a project;
  - web link query strings went into BMO packs;
  - a stale note after a quick second save (a stronger file stamp now);
  - local paths in unparsed Links sections under `--without local-paths`;
  - "Copy to this project" dropped unknown sections (the new copy-from-hub route keeps them);
  - a section with whitespace first was refused with a wrong message;
  - a wrong folder in an error message;
  - duplicate React keys.
  The tenth was this review file.
- `/security-review` (an Opus agent over the branch diff): no findings. One hardening note, fixed in `c1878ac` with a test: the export followed a reference folder that is itself a link.
- Found while building: in System Testing mode the Decisions page offered "Propose a decision". Fixed: `can.propose` is off while testing (`tests/browser/interactions.spec.ts`).
- By hand: not checked by hand in a browser by the main session. The browser tests drive the pages.

## Differences from the wave file

- Decision links merge per whole decision, not field by field. Owner answer, 2026-12-19: decisions keep the whole-record merge. The wave file's wording was wrong about the code.
- The change list does not show the renumbering. Only the apply dialog shows it, before and after.
- `proposed-by` with sign-in off uses the git user name, or "Anonymous". There is no typed-name step.
- `dp find` from the CLI searches project notes only.
- Hub-wide notes are not exported.
- Size grew from M to L (propose, assumptions, export rows and page search).

## Limits and not verified

- A project with an accepted roles file gets `reference` and `decision.propose` only after the file is edited and accepted.
- The names "bmo" and "anonymous" (any case) are reserved: `addUser` refuses them, and an account that already has one owns no proposals (the propose-only guard refuses it). Decisions filed under those names (BMO's, or filed with no signed-in person) cannot be claimed. Proposals are matched by account name, not an ID, so a removed account's name that is created again takes over its proposals; a stable account ID in `proposed-by` is a later change.
- The "only this decision changed" check does not cover the view and flow sync that `Project.edit` runs after an edit.
- The selected reference note is not in the URL.
- Opening a local file in its default app, and uploads, are Wave 16.
- Rules that link to entries are Wave 8.
- BMO reading reference entries is Wave 11.
- The frozen help corpus (`demo/bmo-eval/help-corpus.json`) still quotes the old REC-04 and REC-05 text. It is refreshed on purpose only.
- No real LLM run was made in this wave. No BMO task changed.
- Manual test rows MT-DRAFT-343 to 359 are in `docs/manual-test-plan.md`.

## Notes for the release entry

Added:

- Reference notes: a library of patterns and anti-patterns, per project and hub-wide, with 15 starter entries.
- Decision links (web, repository file, file on this computer), Compliance, cited assumptions, Markdown in decision prose, and a topic filter on the Decisions page.
- `decision.propose`: a person who may propose can file a decision for review.
- Assumptions can be marked wrong; decisions that cite a wrong assumption are flagged.
- `dp check` notes for local files that are not on this computer, and for missing code links.
- Search finds pages; "ADR" finds Decisions.
- Reference notes in the static export, with `--without library` and `--without local-paths`.

Changed:

- `#` lines in decision front matter are kept.
- Decision numbers are allocated across open drafts; renumbering is shown on apply.
- BMO packs drop query strings of web links.

## Questions

None open.

## Feedback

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


### Answers given while building (2026-12-19)

1. `decision.propose` is held by Architect and Engineer.
2. Decisions keep the whole-record merge. There is no field-by-field merge.
3. The session stops before merging, so the owner reviews the starter entries.
4. A single project shows project reference notes only. The hub page exists only in a hub.
