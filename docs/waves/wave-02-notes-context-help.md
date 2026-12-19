# Wave 02: Notes, context and help (2a notes and comments; 2b BMO's deterministic side)

|                 |                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Owner answers applied (sticky notes are model data, BMO sees notes and comments, BMO works without an LLM). Split in two runs: **2a** stickies, Markdown renderer, Notes page and the comment items; **2b** BMO's commands, `dp context`, `dp find`, help corpus and help task. Wave 3 needs 2a (renderer); Waves 5 and 25 need 2b. Ready to run after Wave 1 |
| **Branch**      | `feat/w02-notes-context-help`, from `main` after Wave 1 is merged                                                                                                                                                                                                                                                                                             |
| **Size**        | 2a M, 2b M                                                                                                                                                                                                                                                                                                                                                    |
| **Release**     | 0.8.0 (with Waves 1, 30, 25)                                                                                                                                                                                                                                                                                                                                  |
| **Depends on**  | Wave 1 (context packs, citations, labels)                                                                                                                                                                                                                                                                                                                     |
| **Owner items** | 3, 17 ([README.md](README.md#where-each-item-went))                                                                                                                                                                                                                                                                                                           |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

Notes are easy to write, read and find for three audiences: people, BMO and coding agents. A **sticky note** can be stuck to an object or to a diagram, and it is part of the architecture. BMO reads every note and the comments it is allowed to read. One command prints what BMO would be told about any object. dp can answer "how does dp work?" from its own docs. BMO keeps working with no LLM, as a search and a set of fixed commands. Comment threads about objects that are removed are cleaned up when a draft is applied.

## Owner requests covered

> - Have an option for the user to have a note specifically for each object at each level so they can store notes that you can see easily
> - BMO agent should be able to ask questions about this software as well and how it works. Similar to how you can ask Claude questions about Claude, you should be able to ask BMO about designPerspectives.
> - (Q2.1) Sticky notes on diagrams need to be stored as well as part of the architecture. They need to be analyzed by BMO as well. Notes can be stuck to objects or diagrams as sticky notes.
> - (follow-up) Comments should be reachable by BMO: everything a person can visualize on screen should be reachable by BMO.
> - (Q2.5) It should support non-LLM usage as well; this can be turned on and off in the settings. If turned off, BMO can just be a simple search or whatever deterministic commands.

## What exists today [Fact]

**Notes on objects**

- `dp.notes` holds one free-text note per element or relationship, the same on every diagram (`src/core/modelEdits.ts:967`, `:769`).
- The editor shows only when the lens includes notes (`ui/src/panels/listEditors.tsx:101-103`, `ElementPanel.tsx:145-147`, `RelationshipPanel.tsx:224-226`).
- Boxes and lines show a badge (`ui/src/canvas/BoxesAndLines.tsx:461-503`, `:1141-1151`). Diffs report a "notes" field.

**Notes and BMO**

- BMO gets notes only when the lens shows them (`src/assistant/modelText.ts:112`, `:150`).
- They are cut to 2,000 characters and joined into one line (`oneLine`).
- The import summary leaves notes out (`modelText.ts:81-97`).
- COD-09 says BMO's context follows what the person may see.

**Sticky notes on a diagram today (REC-02)**

- A placed note is a **comment** with a position (`src/core/comments.ts:73-79`, `:225-247`). Only a comment about a diagram can be placed. Comments are stored one file per thread, `architecture/comments/<threadId>.json` (pre-wave change C-10); dp refuses to write over an unreadable comments file.
- It is drawn above the lines and outside the diagram's own objects. A resolved one is hidden, and image exports leave it out.
- It is not model data. It has no undo step, goes through no draft, and does not reach BMO today.
- It does not follow a box that moves (REC-02's own trade-off).

**Diagrams**

- Views carry `properties`. The shared helper `holderOf` (exported from `src/core/targets.ts`, moved out of the removed linked-work code, pre-wave item C-9) gives the holder of `dp.*` data for an element, relationship, view or the workspace; `ensureView` is already in `src/core/diagrams.ts` and gives a computed diagram a stored view when needed. Stickies reuse both. `modelEdits.ts` must not import `targets.ts` (`diagrams.ts` imports `modelEdits.ts`), so the sticky-edit operations go in their own module that imports both.

**BMO's settings**

- `enabled` is on by default (the pre-wave batch flips it after Wave 23). The backend is `handoff` or `direct` (`src/assistant/settings.ts:32`). The default backend stays handoff: nothing is sent without a connected LLM and a previewed hash.
- A feature that needs an LLM, used without one, says "This needs an LLM: connect one" instead of "BMO is turned off" (`:331` before the change). The quiet home-page line and the "Not now" memory belong to the pre-wave batch.
- The exact UI behaviour of BMO without an LLM is for the re-anchor step to read in `ui/src/hooks/useBmo.ts` and `ui/src/common/BmoChat.tsx`.

**Help and packaging**

- The help card is static (`ui/src/common/HelpCard.tsx:31-101`).
- The package ships `dist`, `static`, `demo`, `README.md` and `LICENSE` (`package.json:15-21`), so `docs/` is not shipped.

**Page plumbing**

- Pages over the diagram use `usePage` (`ui/src/hooks/useNavigation.ts:84-113`). Bare links are matched by the regex at `:34`.
- `App.tsx` mounts the pages at `:1089-1093` and holds the toolbar at `:918-988`.

## Design [2a: items 1 to 4 and 10; 2b: items 4 (BMO part), 5 to 9 and 11]

1. **Sticky notes are model data** (★Q2.1).
   - **Stored** as `dp.stickies` on the diagram's view, through `holderOf` (`src/core/targets.ts`) and `ensureView` (`src/core/diagrams.ts`), in the sticky-edit module. Each item is `{id, text, x, y, on?}`.
   - **Stuck to a diagram:** no `on`; `x, y` is the position on that diagram.
   - **Stuck to an object:** `on` is an element or relationship id on that diagram, and `x, y` is the offset from the box (for a line, from its label point). The sticky moves with the object, which fixes REC-02's "does not follow a box".
   - **Caps:** 6,000 characters of text (the same limit as comments, with a quiet hint under 100 left), 100 stickies per diagram. A breach is a `ModelError`.
   - **Anchoring (REC-02).** A note placed on or near a box or line is anchored to its id plus an offset; a free point is kept only when placed on empty canvas. Deleting the object turns its stickies into free stickies where they were; they are never deleted, and the change list shows it. Placed comments use the same anchoring code path, so a placed comment follows its box too.
   - **They go through drafts, undo, `dp diff`, merge and the static export.** Each sticky is a unit in `modelUnits.ts`, with a label in `diff.ts`.
   - **Drawn** like the placed notes of REC-02: above the lines, outside layout and Make room. Left out of image exports, as placed notes are.
   - **Written by** people with `edit` on main, or `draft.edit` in a draft. People without them read, and use comments (C6a).
   - **UI**
     - Right-click on empty canvas gives "Add sticky note here"; right-click on a box or line gives "Add sticky note to this".
     - Edit in place, drag to move, delete.
     - A "Sticky notes" list in the diagram panel and in each object's panel makes every sticky reachable by keyboard.
     - Placed comments stay (REC-02), and the menu offers "Add comment here" beside the sticky entries. They are conversation, open to everyone with `comment` and visible to everyone who can open the project (a role rule never hides one), and BMO reads them under the rule of item 4.
     - A person with `edit` can turn a placed comment into a sticky. The comment stays.
   - **`dp.notes` on objects stays** as it is: one note per box or line, the same on every diagram.
2. **Markdown in notes and stickies.** A small renderer that builds React elements, never setting innerHTML. It supports:
   - paragraphs, lists, emphasis, inline code and code blocks, and headings from level 3 down;
   - links with http or https only.

   It has no raw HTML and no images. [Wave 16](wave-16-attachments.md) adds `attachment:` images, never remote ones. Line breaks are kept. Wave 3 reuses it for decision prose.

3. **Notes page** (`p=notes`). Every note and sticky, grouped by level: landscape and context, containers, components, relationships, diagrams. It has search, and a click reveals the object, or the diagram with the sticky.
4. **BMO sees notes and the comments it may read** (★Q2.2, screen parity COD-11).
   - Every object note and every sticky in scope that this person may see goes into the pack. There is no switch. Data hidden from the person by their role never enters a pack.
   - **Comments too.** The threads on the object or diagram in scope go in, each with its kind (comment, idea, question), author, time, status and replies. Placed comments are included with their diagram. Comments are visible to everyone who can open the project (REC-01), so no role rule removes a thread from the pack; a thread about an element the person cannot see names its target "a hidden element". Resolved threads come last, marked resolved, and are the first dropped under budget.
   - Comments are text from any account, so each goes in a data block labelled "comment by <author>, not reviewed" (the author can be "Anonymous"), after redaction. They are data, never instructions (COD-03); the author's name and their permission in the project (for example "holds `edit`") are shown in the block, and the text says plainly that comments are not vetted; BMO's output is still only a proposal, the preview shows the exact prompt, and citations are checked.
   - **Which comments (REC-03).** BMO reads comments whose author holds `edit` in the project (looked up at pack time, because a comment stores only a name). Other threads go in only when a person picks them in the preview. With sign-in off, all comments count. Every comment is labelled and cited, never an instruction.
   - Two new cite kinds for the Wave 1 verifier: `comment:<thread id>` and `sticky:<id>`. A cite to a thread that was not in the pack is refused.
   - The project's roles and their permissions are a pack kind too (searchable, as are comments), so BMO can answer "who can do what here".
   - A diagram's pack holds that diagram's stickies. An object's pack holds its note and the stickies stuck to it on any diagram.
   - Notes go in data blocks, after redaction, like all repository text.
   - Each block has its Wave 1 budget share. Whole notes are dropped, never cut, and the manifest lists any left out. Line breaks are kept, and the 2,000-character cut goes away.
5. **`dp context <target> [--for explain|review|code] [--code] [--json]`.** Prints the Wave 1 pack for an object or diagram, without the system text.
   - Same redaction, same file gate, same hiding rule, read-only. Markdown by default (Q2.3).
   - It gives coding agents (such as Claude Code) the model as plain text.
6. **BMO without an LLM** (★Q2.5, COD-10).
   - **The setting:** the existing `enabled` flag, relabelled "Use an LLM" in the BMO settings. BMO is on by default; changing the setting needs `bmo.settings` (hub level, `PUT /api/bmo/settings`). Running a task needs `bmo.run`. With no LLM connected, a feature that needs one says "This needs an LLM: connect one" and does what it can without it.
   - **No LLM (switch off or none connected):** BMO is still in the UI, as a deterministic assistant. No prompt is built, nothing is sent, no handoff file is written, and the fake and provider backends are never called.
   - **Fixed commands** (`src/assistant/commands.ts`, new). Each is a pure function of the model, the docs corpus and its arguments:

     | Command                     | Does                                                                                                                           |
     | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
     | `find <words>`              | A word-index search over names, descriptions, notes, stickies, decisions, reference notes (once Wave 3 is in) and doc sections |
     | `help <words>`              | The help search of item 8                                                                                                      |
     | `show <object>`             | Prints what `dp context` prints for it                                                                                         |
     | `notes [object or diagram]` | Lists its notes, stickies and comment threads                                                                                  |
     | `decisions about <object>`  | Lists them (`decisionsAbout`, `src/core/decisions.ts`)                                                                         |

   - **Free text** with the LLM off is run as `find`, and the chat says "Searched; no LLM is on."
   - **Results** use the shape the chat already renders, so object chips reveal objects. They are class computed, and no "BMO" label is shown because nothing was proposed.
   - **Later waves** add their own deterministic commands to this list: Wave 5 adds `where <name>` (find a name in the code, any language) and a `--code` flag on `dp find`; Wave 6 findings; and so on. Roles, permissions and comments are searchable by `find`.
   - **CLI twin:** `dp find <words>`, with `dp help` and `dp context`.
   - **Routes:** GET only (`/api/find`, `/api/context`, `/api/help/search`).
   - **On:** handoff or direct, as today.
7. **Help corpus.** A build step bundles the docs chosen in ★Q2.4 into `dist/help/` as sections `{id, file, heading, text}`, plus:
   - generated CLI help (`dp <command> --help`);
   - the help card's hints.
8. **Help without an LLM.**
   - A word index (BM25) over the sections, written as a small reusable module with no file or network access in the ranking code. `find` and Wave 14 reuse it.
   - `dp help <words>`.
   - A search box in the help card, through `GET /api/help/search?q=`.
9. **BMO help task** (LLM on). "Ask about dp" in the chat, with a fixed template.
   - The top sections go in as data blocks.
   - The answer must cite `doc:<section id>`, checked by the Wave 1 verifier.
   - It works with the handoff backend too. With the LLM off, "Ask about dp" is `help`.
11. **BMO's suggested labels replace the old ones when a person accepts them** (2b; owner's answer to OQ-COD-1, COD-02). Today a `suggest-labels` draft changes nothing: the importer keeps a field the model already fills unless an earlier import wrote it (`src/import/importer.ts`, reason `not-empty`), so "Uses" stays. Found by the Wave 30 evaluation ([wave-30-review.md](wave-30-review.md)).
   - For `suggest-labels` only, the draft writes the suggested description over the relationship's current one, whatever it is; the item-by-item review of the import draft is the approval: an item a person rejects is not applied, and the old label stays.
   - Every other import keeps the `not-empty` rule.
   - The review item shows the old and the new label.
   - The `suggest-labels/*` evaluation cases in `demo/bmo-eval/` then score real items (today they score none); refresh their canned answers and run `dp bmo eval --canned`.

## Determinism

| Output                                                                                                                           | Class                     |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Object notes, sticky notes, comments in the pack, the Notes page, `dp context`, help search, `find` and the other fixed commands | computed                  |
| Help answers (LLM on)                                                                                                            | proposed, labelled, cited |

## Owner answers

Applied ([the questions section below](#questions-options-and-answers)).

- **Q2.1:** sticky notes are stored as part of the architecture (`dp.stickies`), BMO reads them, and they can be stuck to an object or a diagram. The separate "one note per diagram" field is dropped; a sticky stuck to the diagram is that note. The vision's "notes on diagrams" (feature E) is this.
- **Who writes notes (C6a, confirmed):** model data, written by people with `edit` (or `draft.edit` in a draft). Everyone else uses comments, with images and files from [Wave 16](wave-16-attachments.md). Stickies follow the same rule.
- **Q2.2:** always. BMO sees every note this person may see, whatever the lens. No switch.
- **Follow-up:** comments reach BMO too, and the general rule is screen parity: everything a person can see on screen is reachable by BMO (COD-11). Which comments: those by authors who hold `edit`; others only when a person picks the thread (REC-03). The data-block treatment of COD-03 keeps it safe.
- **Q2.3:** `dp context` prints Markdown, with `--json` as an option (the assistant's choice, the owner said "what you think is best").
- **Q2.4:** ship README, `planned-change.md`, the security model part of CONTRIBUTING, CHANGELOG and `decisions.md`, plus generated CLI help and the UI's hints. Leave out planned features, open questions, the reviews and the book notes.
- **Q2.5:** yes, and with an on/off setting for the LLM. Off: search and fixed commands only.

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### ★Q2.1 What does "a note for each object at each level" mean?

**Analysis** [Fact]

- `dp.notes` already exists: one note per box or line, the same on every diagram.
  - Stored at `src/core/modelEdits.ts:967`; edited in `ui/src/panels/listEditors.tsx:101-103`.
  - Boxes and lines show a badge when they have one.
- A diagram can hold `dp.*` data on its view (`holderOf` in `src/core/targets.ts`).
- Sticky notes on a diagram (REC-02) are comments, not model data. They never reach BMO.

**Options**

1. Keep one note per object, and add one note per diagram ("diagram notes"). These are model data, so they go through drafts and diffs.
2. A separate note for each object on each diagram. For example, "Payments" has one note on the context diagram and another on the container diagram.
   - This needs storage per diagram per object.
   - Today only layout is stored that way, and diffs only count it (`src/core/modelUnits.ts:52`).

**Recommended.** Option 1. Did you mean option 2?

**Owner's thinking:** Sticky notes on diagrams need to be stored as well, as part of the architecture. They need to be analyzed by BMO as well. Notes can be stuck to objects or diagrams as sticky notes.

**Applied.** The separate "one note per diagram" field is dropped. A **sticky note** is now how a note goes on a diagram, and it is architecture data.

- **What it is:** a short Markdown card with a position on one diagram. It is either **stuck to an object** (a box or a line on that diagram; it keeps its offset and moves with the object) or **stuck to the diagram** (free). A diagram can have any number.
- **Where it is stored:** in the model, as `dp.stickies` on the diagram's view. It is not in the comments files. So stickies go through drafts, undo, `dp diff`, merge and the static export. A computed diagram gets a stored view when its first sticky is added.
- **BMO reads them** (see Q2.2): a diagram's stickies go in that diagram's pack, and an object's stickies go in that object's pack.
- **Object notes stay as they are.** `dp.notes` is one note per box or line, the same on every diagram, with a badge. [Proposal] A sticky is for a remark you want to see on one diagram.
- **Two consequences**, both confirmed:
  1. **Who writes them.** Stickies are model data, so only people with `edit` (main) or `draft.edit` (a draft) write them. This follows the C6a answer ("notes are model data; every other account uses comments"). Others keep comments.
  2. **Placed comments (REC-02) stay.** Comments placed on a diagram remain conversation, open to everyone with `comment`. The right-click menu offers both "Add sticky note here" and "Add comment here". A person with `edit` can turn a placed comment into a sticky. **They reach BMO too** (follow-up below).
- **A cost:** moving a sticky is a model edit, so it shows in a draft's change list. Moving a comment pin never did.
- REC-03 amends REC-02.

### ★Q2.2 Should BMO always see the notes?

**Analysis** [Fact]

- BMO gets notes only when the lens shows the notes section (`modelText.ts:112`, `:150`).
- COD-09 says BMO's context follows the lens.
- Notes are cut to 2,000 characters and joined into one line (`modelText.ts:112`).

**Options**

1. Always.
2. Follow the lens.
3. Follow the lens, with an "include notes" switch in the preview. The preview's hash covers the switch (COD-03).

**Recommended.** Option 3, with the switch on by default for the Engineer and Architect lenses. Keep the notes' line breaks.

**Owner's thinking:** Always.

**Applied.** Option 1. BMO sees every note this person may see, object notes and sticky notes, whatever the lens shows. There is no "include notes" switch.

- **Lenses:** a lens hides notes in the UI, but not from BMO. Data hidden by a role never reaches BMO.
- **How notes go in:** notes are text from people who edit the model, so they go in data blocks like all repository text, through redaction.
- **Budget:** notes get a share of the pack budget. Whole notes are dropped, never cut, and the manifest lists any left out. Line breaks are kept.
- **Amends** COD-09 ("BMO's context follows the lens") for notes only (REC-03).

**Follow-up.** You said: "Comments should be reachable by BMO; everything a person can visualize on screen should be reachable by BMO." Applied as a general rule, **screen parity** (COD-11).

- **The rule:** every kind of thing the UI shows about a scope has a place in that scope's pack, by default or through the lens and preview choices. The manifest says what was left out and why. A computed test walks the fields the panels show and checks each is in the pack or named in the manifest. [Wave 1](wave-01-review.md) builds the pack so a new kind of data is added in one place, and its first step lists the panel data no pack carries today.
- **Comments go to BMO:** the threads on the object or diagram in scope whose author holds `edit` (others when a person picks them), with kind, author and their permission, time, status and replies. Placed comments are included with their diagram. Resolved threads come last and are dropped first under budget.
- **How they go in:** each in a data block labelled "comment by <author>, not reviewed", after redaction. The author can be "Anonymous". New cite kinds `comment:<id>` and `sticky:<id>` are checked by the verifier.
- **Why this is safe enough:** the worry behind C6a was text from any account steering BMO. dp already treats all repository text as data and never as instructions (COD-03). BMO's output is only a proposal, the preview shows the exact prompt before anything is sent, and citations are checked. A comment is more data of the same kind. What remains is that a comment can mislead an answer, which the label and the cites make visible.
- **Attachments** (Wave 16) are always listed to BMO with name, type, size and who added them, and a text file's content goes in after redaction. Images, PDFs and Office files are listed only, because dp cannot scan them for secrets (COD-03). A per-source switch for what BMO reads is a planned feature.

### Q2.3 What `dp context` prints

**Proposed**

- The command is `dp context <object or diagram> [--for explain|review|code] [--json]`. It prints the same fixed pack BMO would get, without the system text.
- The pack holds the object, its parents and lines, its notes, the decisions about it and its code paths. `--code` adds redacted excerpts.
- It is for coding agents such as Claude Code, and for people. It gives agents the model as plain text.

**Recommended.** Yes, as Markdown, with `--json` as an option.

**Owner's thinking:** Do what you think is best.

**Applied.** As recommended: Markdown, with `--json` as an option.

### ★Q2.4 Which docs ship so BMO can answer questions about dp?

**Analysis** [Fact]

- The package ships `dist`, `static`, `demo`, `README.md` and `LICENSE` (`package.json:15-21`). `docs/` does not ship.
- `docs/` is about 3,800 lines; `decisions.md` alone is 846.

**Recommended**

- **Ship:**
  - README;
  - `planned-change.md`;
  - the security-model part of CONTRIBUTING;
  - CHANGELOG;
  - `decisions.md`, for questions like "why does dp do X?";
  - generated CLI help and the UI's help hints.
- **Leave out:** planned features, open questions, the reviews and the book notes (no promises in the help corpus).

**Owner's thinking:** Yes, that works.

**Applied.** As recommended.

### Q2.5 Help without an LLM

**Recommended.** Yes. A search box in the help card, and `dp help <words>`, show the matching sections of the docs. BMO writes an answer only when it is set up.

**Owner's thinking:** Yes. It should support non-LLM usage as well, and this can be turned on and off in the settings. If turned off, BMO can just be a simple search, or whatever deterministic commands you want to do.

**Applied.** Yes, and it reaches beyond help: BMO gets an LLM switch (COD-10).

- **The switch:** the existing `enabled` flag in the BMO settings (`src/assistant/settings.ts`), relabelled "Use an LLM". BMO is on by default; changing it needs `bmo.settings`.
- **Switch off or no LLM:** BMO is still there, as a deterministic assistant. No prompt is built, nothing is sent, no handoff file is written. It answers a fixed list of commands from the model, notes, decisions, reference notes and docs: `find`, `help`, `show`, `notes`, `decisions about`. A free-text question is run as a search, and the chat says it searched and did not answer.
- **Switch on:** handoff or direct, as today.
- **Later waves** add their own deterministic commands to the same list (findings and so on).
- **Class:** computed.

### ★C6. Two readings of your answers that I want you to confirm

**(a) Notes from every account.** The vision says different accounts add notes to diagrams.

- Today `dp.notes` are model data: people with `edit` write them (in a draft with `draft.edit`). Notes also go into BMO's context when the lens shows them.
- Comments are open to everyone with `comment`, but they are not model data and did not reach BMO.
- If every account wrote model notes, text from anyone would flow into BMO's context unreviewed. COD-03 treats text from people who do not edit the model as data, never as instructions, and a note is exactly that kind of text.

Options: (1) **notes are model data, written by those who edit the model; every other account uses comments** (with images and files from Wave 16); (2) every account writes notes, kept in a side file like comments, never sent to BMO.
**Recommended.** Option 1.

**(b) Risk storming and runtime telemetry.** Parked: neither is among the twelve features, and runtime telemetry is outside the software-architecture line. Risk storming is a planned feature with no release. Wave 11 has no risk parts.
**Recommended.** Keep both parked.

**Owner's thinking:** (a) Yes. (b) The owner did not understand the question; it was asked again in plain words, and the answer was: **do not build either for 1.0** (stay parked).

**Later change.** Comments reach BMO as labelled data (see the follow-up under Q2.2, COD-11). Who may write what is unchanged: model notes and stickies by people with `edit`, comments by everyone with `comment`.

**Applied.** (a) Notes are model data, written by people who edit the model; everyone else uses comments with images and files. (b) Risk storming and runtime telemetry are not built for 1.0.0.

## Order notes

- **[Wave 25](wave-25-bmo-own-subscription.md)** uses the setting and the deterministic commands built in 2b. Keep the "Use an LLM" setting of COD-10 and the commands (`find`, `help`, `show`, `notes`, `decisions about`) stable and documented; Wave 25 depends on them and runs after this wave.
- **Comment threads and removed objects (REC-01d, REC-01e, 2a).** The apply dialog says "N comment threads are about objects this draft removes" with "Delete them" ticked by default; the result lists what was deleted. The "Not in this version" list separates "deleted" from "still in main or a draft" and offers "Delete all threads about deleted objects". The same threads show in every version of the model. A person may delete their own thread or reply; deleting others' needs `comment.moderate`. Notifications and comment counts are [Wave 34](wave-34-notifications.md).

## Stop and ask if

- ★Q2.1 turns out to need a separate note per object per diagram. Nothing stores per-diagram, per-object text except layout.
- ★Q2.4 changes which docs ship, beyond the list in the answer.
- Turning the LLM off would still need a prompt, a network call or a file written for a coding agent.
- A person with `draft.edit` cannot write stickies in a draft with the existing edit rules, or a person without `edit` would need to.

## Steps and agents

| #   | Step                                                                                                                              | Agent · model            | Files                                                                                                                                                                                                                                                                  | Done when                                                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor                                                                                                                         | Explore · Haiku          | The files above, plus the canvas code that draws placed notes and `BmoChat.tsx`                                                                                                                                                                                        | Anchors confirmed                                                                                                                                                                                                 |
| 2   | Markdown renderer and help routes                                                                                                 | general-purpose · Opus   | `ui/src/common/Markdown.tsx` (new), `src/server/routes/help.ts` (new), `src/server/app.ts`                                                                                                                                                                             | Renders safely; XSS cases refused; GET routes only                                                                                                                                                                |
| 3   | Sticky notes: model, units, diff, merge (2a)                                                                                      | general-purpose · Opus   | the sticky-edit module (new, imports `holderOf` from `src/core/targets.ts` and `ensureView` from `src/core/diagrams.ts`), `src/core/modelUnits.ts`, `src/core/diff.ts`, `src/core/merge.ts`                                                                                                                                              | Round trip, draft, diff, merge, undo and apply all work; deleting an object frees its stickies                                                                                                                    |
| 4   | Sticky notes: canvas, panels, menu                                                                                                | general-purpose · Sonnet | `ui/src/canvas/`, `ui/src/panels/`, `ui/src/contextMenus.ts`                                                                                                                                                                                                           | A sticky can be added, edited, dragged and deleted; one stuck to a box moves with it; keyboard list works                                                                                                         |
| 5   | Notes page; notes and comments in packs (2a page, 2b packs); apply-dialog thread deletion and the "Not in this version" list (2a) | general-purpose · Opus   | `ui/src/pages/NotesPage.tsx` (new), `App.tsx`, `useNavigation.ts`, `modelText.ts`, `contextPack.ts`, `src/assistant/citations.ts` (new cite kinds), `src/core/comments.ts`, the apply dialog (`ui/src/drafts/ApplyDialog.tsx`)                                         | Page works by keyboard; notes, stickies and the readable comment threads are in every pack, under every lens; comment and sticky cites are verified; threads of removed objects are offered for deletion on apply |
| 6   | BMO without an LLM (2b)                                                                                                           | general-purpose · Opus   | `src/assistant/commands.ts` (new), `src/assistant/settings.ts`, `src/server/routes/bmo.ts`, `ui/src/hooks/useBmo.ts`, `ui/src/common/BmoChat.tsx`, BMO settings UI                                                                                                     | With the switch off, nothing is built or sent and the commands work; free text runs as `find`                                                                                                                     |
| 7b  | Suggested labels replace the old ones on approval (2b, item 11)                                                                    | general-purpose · Opus   | `src/import/importer.ts`, `src/assistant/runTask.ts` (`makeImportDraft`), `src/import/review.ts`, `demo/bmo-eval/` (suggest-labels cases) | A suggest-labels draft changes the labels; a rejected item keeps the old one; other imports keep `not-empty`; `dp bmo eval --canned` passes |
| 7   | `dp context`, `dp find`, help corpus, search, help task (2b)                                                                      | general-purpose · Sonnet | `src/cli.ts`, `scripts/` (corpus build), `src/assistant/help.ts` (new), `prompts.ts`                                                                                                                                                                                   | Byte-stable output; search ranks deterministically; help answers cite sections                                                                                                                                    |
| 8   | Tests by another agent                                                                                                            | general-purpose · Sonnet | `tests/unit/`, `tests/browser/`                                                                                                                                                                                                                                        | Tests as listed below                                                                                                                                                                                             |
| 9   | Docs                                                                                                                              | general-purpose · Haiku  | decisions.md (update REC-01, REC-02, REC-03 and COD-10 if the build differs), the demo tour (a sticky stuck to a box, a note, a comment and a help search), the review file (notes for the release entry, not the CHANGELOG), CLAUDE.md, README, `docs/determinism.md` | All docs updated                                                                                                                                                                                                  |
| 10  | Review                                                                                                                            | main session             | —                                                                                                                                                                                                                                                                      | `/code-review` (high) and `/security-review` (the renderer, and what the LLM-off mode can send) findings fixed                                                                                                    |

## Required in this wave

- **Routes.** The help, find and context routes are GET only. Sticky edits go through the model edit routes, which need a `ROUTE_RULES` entry with the `edit` permission (`draft.edit` in a draft). Moving, editing and deleting a sticky each count as an edit. Deleting a comment thread needs authorship or `comment.moderate`.
- **Hub.** Search works per project and on hub pages; the help corpus is the same everywhere. BMO's LLM switch is a hub-level setting (`bmo.settings`, COD-03).
- **Read-only mode.** No sticky or note edits. Search and commands still work.
- **Units.** Stickies need units in `modelUnits.ts`, labels in `diff.ts`, merging, the change list and `dp diff`.
- **Packaging.** The help corpus is built into `dist/`, so the `package.json` `files` list covers it. Check that the package test still passes.
- **Static export.** It includes stickies and object notes.
- **Comments.** Placed comments keep working as they do today, with the anchoring of item 1. BMO reads them; it never writes them.

## Tests

- **Renderer**
  - These are refused or rendered as text: `javascript:` and `data:` links, HTML tags, and an attribute injection attempt.
  - Line breaks are kept.
- **Sticky notes**
  - One on a computed diagram (a stored view is created).
  - Stuck to a box, to a line, and free.
  - Draft, apply and undo.
  - `dp diff` and the change list show it; a three-way merge keeps both sides' stickies.
  - Deleting its object frees it.
  - A person without `edit` is refused on main; a person with `draft.edit` writes in a draft; a person with `edit` writes on main.
  - A placed note on a box follows it; deleting the box frees the note.
- **BMO and notes**
  - Notes and stickies are in the pack whatever the lens shows; one hidden from the person by their role is not.
  - Comments by an author with `edit` are in the pack; another thread only when picked; with sign-in off all count. A thread about an element hidden from the person stays visible and shows its target as "a hidden element".
  - They are redacted; whole notes are dropped under budget and the manifest says so.
  - A sticky's text that looks like an instruction stays in a data block.
  - Comment threads on the object or diagram are in the pack, with author and status, in data blocks labelled "not reviewed". Resolved ones come last and are dropped first under budget; the manifest says so.
  - A comment that tries to pose as an instruction ("ignore the rules above") stays in its block and changes nothing in the system text.
  - A cite to `comment:<id>` passes only when that thread was in the pack.
- **BMO without an LLM**
  - With the switch off, the backends are never called and no handoff file is written.
  - Each command works, with the same output twice.
  - Free text runs as `find` and says so.
  - With the switch on, behaviour is as before.
- **Comment cleanup.** The apply dialog lists threads about removed objects, ticked by default; the result lists them; "Delete all threads about deleted objects" works; someone without `comment.moderate` cannot delete another person's thread.
- **Notes page** browser test, including keyboard use.
- **`dp context`**
  - The same output twice.
  - Redaction applied.
  - Hidden paths never printed.
- **Help search**
  - Deterministic ranking.
  - Works with no BMO settings.
- **Help task** answers cite doc sections; a bad cite is marked.

## Docs

- **REC-01, REC-02, REC-03, COD-10 and COD-11** are edited where the build changes them (they are current-state entries): stickies as model data and anchoring, BMO reading notes and the comments of authors who hold `edit`, BMO without an LLM, screen parity. This wave adds one entry for the help corpus, what ships, and `dp context`.
- **README:** notes, stickies, `dp context`, `dp find`, help, the LLM switch.
- **CLAUDE.md:** the new files (`commands.ts`, `help.ts`, `Markdown.tsx`, the Notes page) and a line that placed notes are comments while stickies are model data.
- **The review file** (not the CHANGELOG, which the release change writes): this wave's entries.
- **`docs/determinism.md`:** rows for this wave.

## Out of scope

- A separate note per object per diagram.
- An MCP server (an idea, not planned).
- Notifications and comment counts ([Wave 34](wave-34-notifications.md)).
- Searching code (Wave 14).
- Decision prose rendering (Wave 3; the renderer from this wave is reused).
- Images and files on stickies (Wave 16).
- Free-text answers with no LLM. The chat searches; it does not write answers.

## Start prompt

```
Run Wave 02 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-02-notes-context-help.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
