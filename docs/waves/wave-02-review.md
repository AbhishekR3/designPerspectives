# Wave 2 review: Notes, context and help

|                   |                                                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave**          | 2, Notes, context and help (2a notes and comments; 2b BMO's deterministic side)                                                                           |
| **Release**       | 0.8.0 (with Waves 1, 30, 25)                                                                                                                              |
| **Branch**        | 2a: `feat/w02-notes-context-help`; 2b: `feat/w02b-context-help`                                                                                           |
| **Merge**         | 2a: PR #26, merge commit `2f6e875`, 2026-12-18 (commits `07f817a` to `d2338f7`). 2b: PR #27, merge commit `27e23da`, 2026-12-18. Fix after the close (sticky and comment cites): PR #29, merge commit `2da8ca8`, 2026-12-18                                                     |
| **Size**          | planned M + M; built 2a M, 2b M–L (about 158 files, 11,500 lines added from `07f817a` to the head of 2b; about 3,400 lines of them tests; the help corpus and its cases are about 1,700) |
| **Real runs**     | None. BMO was on (handoff backend) with no LLM connected, so BMO was not used for any check, and no real LLM run was made in this wave                    |

Both parts were built in one session (the owner's scope: 2a then 2b).

## What was built

### 2a: notes and comments

- **Sticky notes are model data** (REC-02, ★Q2.1). Stored as `dp.stickies` on a diagram's view: `{id, text, x, y, on?}`, id `st-` plus 10 hex, positions in canvas units, 6,000 characters, 100 per diagram. Data rules in `src/core/stickyData.ts`, edits in `src/core/stickies.ts` (all through `modelEdits.ts`), one unit per sticky in `modelUnits.ts`, a "Sticky notes" group in `diff.ts`, the change list, `dp diff` (`cliReports.ts`) and History (`history.ts`), a field merge in `merge.ts` (text conflicts, the draft's place wins), checks in `validate.ts`. A sticky stuck to an object follows it; when the object leaves the diagram or is deleted the sticky is freed where the object was, never deleted. On a flow a sticky sticks to a box only.
- **Routes:** `POST /api/diagrams/:key/stickies`, `PATCH` and `DELETE /api/diagrams/:key/stickies/:id` (permission `edit`; each one undo step), and `GET /api/notes` (every object note and sticky of the version shown). `--without notes` of the static export also leaves out stickies.
- **Canvas and panels:** stickies drawn above the diagram, outside layout and left out of image exports (`ui/src/canvas/CanvasStickies.tsx`, `stickyState.ts`, `anchors.ts`); Add sticky note here / to this in the right-click menus; a Sticky notes list in the diagram and object panels (`panels/StickyList.tsx`) for the keyboard.
- **Comments anchored (REC-01, REC-02):** a placed comment dropped on a box keeps an `anchor` (position is the fallback) and follows it; "Make a sticky note from a placed comment".
- **Comments of deleted objects (REC-03):** "Not in this version" tells `missingIn` deleted from still in main or a draft; the apply dialog offers to delete the threads about objects the draft removes (ticked by default; only threads the person may delete: `comment` plus author, or `comment.moderate`) and lists what was deleted (`threadsDeleted`, `threadsKept`).
- **One safe Markdown renderer** (`src/shared/markdown.ts`, `ui/src/common/Markdown.tsx`): React elements only, http and https links only, no HTML, no images, line breaks kept. BMO's chat uses it with links off.
- **The Notes page** (`p=notes`, `ui/src/pages/NotesPage.tsx`): every object note and sticky, grouped by level, with search; a row reveals the object or opens the diagram on the sticky.
- **Demo:** a sticky on API Application, a free sticky on the landscape and a question comment anchored to API Application (`scripts/make-demo.ts`, `demo/`).

### 2b: BMO's deterministic side

- **BMO sees notes and comments (COD-11, REC-03).** Packs carry every object note and sticky in scope whatever the lens, whole, line breaks kept (`src/assistant/packNotes.ts`), and the comment threads whose author holds `edit` (all, with sign-in off; others when a person picks them in the preview), each in its own data block labelled "not reviewed" (`packComments.ts`). New cite kinds `sticky:<id>` and `comment:<thread id>` checked by `citations.ts`. The preview lists `pickableThreads`; selectors carry `threads`.
- **`dp context <target> [--for explain|review|code] [--code] [--json]`** prints the pack as Markdown (`src/assistant/contextText.ts`), same redaction, same file gate, read only. Exit codes: ok 0, unknown target 1. `GET /api/context`.
- **BMO without an LLM (COD-10).** `src/assistant/commands.ts`: `find`, `help`, `show`, `notes`, `decisions about`; free text runs as `find` and the chat says "Searched; no LLM is on." `dp find` (exit codes found 0, none 1), `GET /api/find`, `GET /api/bmo/command`. The chat renders the results as computed, with chips that reveal objects, threads, stickies and help sections (`ui/src/common/BmoChat.tsx`, `BmoAnswer.tsx`).
- **The Use an LLM switch** (settings, `src/assistant/settings.ts`): off, BMO builds no prompt, sends nothing and writes no handoff file, checked before any injected backend. `dp scan --prompt`, the Import page's hand-off and `dp bmo eval --preview` / `--yes-send` are refused with "LLM use is off in the BMO settings."; `dp scan` and `dp bmo eval --canned` keep working.
- **Help (COD-14).** `src/core/wordIndex.ts` is a reusable BM25 index (no file or network access, ties by id). `src/assistant/help.ts` and `src/helpBuild.ts` build the corpus (README, `planned-change.md`, the security model, CHANGELOG, `decisions.md`, CLI help, the help card's hints in `src/shared/helpHints.ts`) into `dist/help/corpus.json`. `dp help <words>` (an exact command name still prints that command's help), `GET /api/help/search` (also on hub pages), a search box in the help card. The help task (`--task help`, template `help@1`, "Ask about dp"): the top sections go in as data blocks and the answer cites `doc:<section id>`, checked against what was sent. Three evaluation cases (`demo/bmo-eval/cases/help/`) run on a frozen corpus (`demo/bmo-eval/help-corpus.json`, refreshed on purpose with `scripts/make-help-corpus.ts`).
- **Suggested labels replace the old ones (OQ-COD-1, COD-02).** For `suggest-labels` drafts only, `importer.ts` writes the suggestion over the relationship's current description; the review (`review.ts`, `ImportReview.tsx`) shows the old label, and an item a person rejects is not applied. Every other import keeps the `not-empty` rule. The `suggest-labels` evaluation cases now score real items.
- **Decision entries edited:** REC-01, REC-02, REC-03, COD-02, COD-10, COD-11 and the new COD-14 in `docs/decisions.md`. Also `docs/determinism.md` (rows for notes, `dp context`, the commands, the help task, the LLM switch), `docs/CONTRIBUTING.md` (security model), `.claude/CLAUDE.md` (code map), `README.md`, `demo/README.md` (tour stops 20 and 21).

## How it was checked

- **2a:** full `npm run ci` passed (202 s). Tests written by an agent that did not write the code: `tests/unit/stickies.test.ts` (47), `comments-cleanup.test.ts` (22); the Markdown renderer `markdown.test.ts` (14); browser specs `stickies.spec.ts` (7), `notes-page.spec.ts` (3), `apply-threads.spec.ts` (1), `comment-notes.spec.ts`. The browser agent found and fixed one UI bug (a comment note covered a sticky's editor).
- **2b:** tests by an agent that did not write the code: `bmo-commands.test.ts` (12), `cli-context.test.ts` (9), `bmo-notes-pack.test.ts` (9), `bmo-llm-switch.test.ts` (6), `bmo-help-task.test.ts` (6), `bmo-help-eval-corpus.test.ts` (2), `help-corpus.test.ts` (6), `word-index.test.ts` (6), `suggest-labels-replace.test.ts` (7), `wave-02b.test.ts` (8: instructions in stickies and comments stay data, comment authors in a single project and a hub, hidden elements and resolved threads in find and notes, LLM off, GET-only routes); browser `bmo-commands.spec.ts` (5: commands with no LLM and with LLM use off, nothing sent, no handoff file; help card search by keyboard; picking a thread changes the preview's hash). `tests/TESTS.csv` gained 177 rows and lost 5 over both parts (`git diff 07f817a^ HEAD -- tests/TESTS.csv`).
- **`/code-review` (high), 2a:** 6 findings, all fixed with regression tests: a boundary drop was refused only by the client, now by the server; History did not list sticky changes; a sticky freed in a draft and deleted on main conflicted (now deleted, no conflict); "Only in a draft" also covered threads still in main (renamed "Still in main or a draft"); a relationship sticky on a flow was drawn at the wrong place (now refused); freeing built position maps for every view (now lazy). `/security-review`, 2a: no findings.
- **`/code-review` (high), 2b:** 9 findings, all fixed (`e4be5b9`, `1a9c119`): evaluation dropped cases expecting `sticky:` or `comment:` refs; command lines over 500 characters were refused (now up to 4,000); command words hijacked LLM questions (with an LLM on only `/find`, `/show`, `/notes`, `/decisions about`, `/help` run as commands); `--for review` of a relationship picked a diagram that does not draw it; "decisions" without "about" gave usage and is now a search; the help card kept an old query; bare `notes` listed notes on lines to hidden elements; `dp find --path` was unclear; and this file's reason for the surface change. The main session also made `dp help <exact command>` print that command's help again.
- **`/security-review`, 2b:** no findings. It checked the switch's gate order and every path that writes a handoff file, the new GET routes in a hub, `/api/context` with code (the existing file gate and redaction), the help corpus files, comment block labels, picked threads, the new cites, the UI sinks and `replaceDescriptions`. One minor point below the bar: `dp scan --prompt` on a project inside a hub reads that project's `.dp/bmo.json`, not the hub's (a local operator action; see Limits).
- **Final `npm run ci`, 2b:** all checks passed in 205 s (102 test files, 1,990 unit tests; 360 browser tests; `static/`, `demo/` and `tests/TESTS.csv` unchanged after a rebuild; the package installs and runs).
- **Public surface:** `npm run surface:update` was run for both parts; `tests/fixtures/surface.json` carries the changes below.
- **By hand:** nothing beyond the browser specs. BMO was on with no LLM connected, so it was not used for any check.
- **Real runs after the close (fix PR #29, `2da8ca8`):** two smoke runs on scratch copies of the demo, the owner's settings untouched. (1) A handoff through `scripts/bmo-handoff-gate.ts`, `explain` on `api-application`, answered blind by a fresh agent that read only `prompt.md`: the prompt held the note, the sticky note, the comment block (labelled not reviewed) and the roles block, and the answer was **refused**: the answer check in `tasks.ts` kept its own list of cite kinds without `sticky` and `comment`, while the schema and `CITE_RULES` offered them, so every answer citing a sticky note or a comment failed. The unit tests checked `citations.ts` directly and missed it. Fixed: one `CITE_KINDS` list in `prompts.ts` (a `Record<BmoCiteKind, true>`, so a kind left out fails `tsc`) feeds the schema and the check; the prompt bytes did not change. After the fix the same answer gave 12 of 12 statements cited, the sticky and the comment among them. Regression test by another agent: `tests/unit/bmo-cite-kinds.test.ts` (3; it failed with the old list). (2) Ollama `gemma3:1b` through `dp bmo run --yes-send`: `explain` and the new `help` task ran end to end (preview, send, parse, citation check); the 1B model's claims were all held back as bad cites (2 and 13), as expected for its size. Also fixed: "1 value in the text blocks were hidden" now says "was".

## Differences from the wave file

- **"Stop and ask" fired once and was answered** (owner, 2026-12-18): "Turning the LLM off would still need ... a file written for a coding agent." Answer: with the Use an LLM switch off, `dp scan --prompt`, the Import page's hand-off and `dp bmo eval --preview` / `--yes-send` are refused ("LLM use is off in the BMO settings."); `dp scan` and `dp bmo eval --canned` keep working. Scope answer: 2a then 2b in one session.
- **Decided without asking** (recommendations, to confirm):
  - `dp context --for review` uses the challenge pack: an object's own diagram, else its parent's, else the landscape; for a relationship, the deepest diagram that draws it. `--for code` is the explain pack with code.
  - `find` on a hub page without a project is not offered (help search is).
  - A handoff backend is not "an LLM connected" for the chat, so the chat runs commands.
  - With an LLM on, only `/find`, `/show`, `/notes`, `/decisions about` and `/help` run as commands (a code-review finding: plain questions starting with those words went to the command).
  - Sticky positions are in canvas units; sticky ids are `st-` plus 10 hex.
- **Added to the wave:** the server refuses a sticky dropped inside a boundary; "Make a sticky note from a placed comment"; the old and new label in the import review.

## Limits and not verified

- `dp scan --prompt` on a project inside a hub reads that project's own `.dp/bmo.json`, not the hub's, to decide whether LLM use is off (found by the 2b security review; a local operator action, not exploitable).
- A sticky freed on a diagram that was never opened (no stored positions) uses its offset as the point.
- Deleting the element a diagram belongs to removes that diagram and its stickies.
- An older dp drops a comment's `anchor` when it saves the thread.
- Line hit-testing for a drop uses the straight segment between box centres.
- Sticky cards have no arrow-key nudge (the list in the panels is the keyboard route).
- The chat's own preview card has no thread picking; the preview sheet has it.
- The hiding rule input is empty until Wave 19, so hidden-element behaviour is tested through the commands only.
- `/api/bmo/command` carries the line in the URL: a very long non-ASCII paste can exceed the 16 KiB header limit (431).
- `commands.ts` imports `help.ts`, which imports `cli.ts`: an import cycle that works because `program()` is only called at run time.
- The help evaluation cases run on a frozen corpus (`demo/bmo-eval/help-corpus.json`) that must be refreshed on purpose (`scripts/make-help-corpus.ts`); the frozen text still has a link to the deleted wave file and the "not built yet" lines of the time it was made.
- `find` and `/api/bmo/command` on a hub page without a project are refused (help search works).
- The Notes page has no browser test in the static export.
- No real LLM run was made, so the help task and the notes-and-comments packs are checked against canned answers only.
- Manual test plan rows: MT-DRAFT-312 to 318 (2a) and MT-DRAFT-319 to 324 (2b) were added; the "not built yet" list (section 27) no longer names Wave 2.

## Notes for the release entry

Added:

- Sticky notes: short Markdown cards on a diagram, stuck to an object or a line (they follow it) or to the diagram, stored in the model (`dp.stickies`), with drafts, undo, merge, `dp diff`, History and the static export; the Notes page lists every object note and sticky.
- Placed comments anchor to the box they are dropped on; applying a draft offers to delete the comment threads about objects it removes.
- BMO reads every object note and sticky note and the comment threads of people who can edit (others when picked), each comment labelled not reviewed; new cites `sticky:` and `comment:`.
- `dp context`: prints what BMO would be told about an object or diagram, as Markdown or JSON.
- BMO with no LLM: `find`, `help`, `show`, `notes` and `decisions about` in the chat, `dp find`, `dp help`; the Use an LLM switch turns every prompt off.
- Help about dp: a search over dp's own docs (`dp help`, the help card) and "Ask about dp" with cited answers.

Changed:

- BMO's suggested labels replace a relationship's current description when a person accepts them in the import review (the review shows the old label).
- "Not in this version" tells deleted from still in main or a draft.

## Questions

None.

## Feedback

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
