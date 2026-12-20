# Wave 16: Images and files on notes, comments, decisions and diagrams

|                 |                                                                                                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**      | In progress: 16a, then 16b. Owner answers applied (questions C4 and C5: people with the `attach` permission can attach, up to 10 MB per file, stored locally and opened directly). The wave also builds how files and code files open (SEC-03). Ready to run after Wave 3                |
| **Branch**      | `feat/w16-attachments`, from `main` after Wave 3 is merged                                                                                                                                                                                                   |
| **Size**        | M–L                                                                                                                                                                                                                                                          |
| **Release**     | 0.9.0 (with Waves 3, 4, 27, 32a, 34)                                                                                                                                                                                                                         |
| **Depends on**  | Wave 2 (the Markdown renderer, sticky notes), Wave 3 (the Decisions page and its links section, including the `local:` link kind). [Wave 26](wave-26-review.md) (0.7.0) is merged first, so `attach` is a permission a project gives to roles |
| **Owner items** | Feature E of [../product-vision.md](../product-vision.md): "different accounts who can add notes/images/files to the diagrams". Replaces Wave 3's optional upload step (Q3.5 option 2)                                                                       |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

People with the `attach` permission can attach images and files to a diagram, a box or line, a decision, a note or a comment, and everyone who can see the project can see them. A whiteboard photo, a PDF of a contract, a spreadsheet, a screenshot of a console. BMO can reach what a person can see (COD-11): every attachment is listed to it, and the text of text files goes in after redaction; images, PDFs and Office files are listed but their contents are never sent. A file on the reader's own computer can be referenced and opened with one click. Code files, original and planned, open inside dp, clearly labelled. Nothing attached is ever run or shown in a way that could execute.

## Owner request covered

> E. Collaboration / Notes - Supporting different accounts who can add notes/images/files to the diagrams

## What exists today [Fact]

- **No attachment of any kind.** Comments, notes and decisions are text. Sticky notes on a diagram (REC-02) are comments with a position (`src/core/comments.ts`). Wave 2 turns them into model data (`dp.stickies`, REC-03); placed comments stay.
- **Comments** need the `comment` permission (REC-01), and are stored one file per thread (`architecture/comments/<threadId>.json`), with a 6,000-character text cap (`COMMENT_MAX`, `src/shared/types.ts:676`).
- **A request body must be JSON under 5 MB** (`src/server/requestProtection.ts:12`, `:96-106`). This rule is also the cross-site defence.
- **Drafts copy the whole decisions folder** into the draft and into its base (`create()` in `src/core/drafts.ts:231-235`), so a file kept inside `decisions/` would be stored three times per draft.
- **Secrets.** A decision holding a secret is refused (COD-03). Binary files cannot be scanned for secrets.
- **The static export** lists attachments by name and path and leaves the files out by default ([Wave 21](wave-21-static-export.md)).
- **Precedents for files beside the model** with a store, routes and UI: the comments files (REC-01), the checklist files (REC-05).
- **Code files** open in dp's own viewer (`FilePanel`); a draft's planned code edits are read through `src/core/codeFiles.ts`. dp can also edit real code files on main today; this wave removes that (item 14).
- **`dp.links`** holds `{label, url}` lists on elements (`src/core/modelEdits.ts:957-961`).

## Design

1. **Store** (`src/core/attachments.ts`, new). Content-addressed files in `architecture/attachments/<sha256>.<ext>`. The same bytes are stored once. The store sits outside `decisions/` and outside every draft, so drafts never copy it. Like the comments and checklist files, it is beside the model, not in it; a decision entry adds it to CLAUDE.md's list of files outside the workspace.
2. **References are model data.** An object that has attachments carries a `dp.attachments` property: a list of `{hash, name, type, size, by, at}`. A decision lists them in an `## Attachments` section. A comment holds the same list in `comments.json`. So references go through drafts, undo, `dp diff` and merge; the file store itself does not.
3. **Upload, up to 10 MB per file.** Base64 inside the 5 MB JSON limit cannot carry 10 MB, so the upload is a raw body on its own route, `POST /api/attachments`, with its own limit. The cross-site defence has to survive that change, because today it rests on "the body must be JSON" (`requestProtection.ts:96-106`):
   - the request must be `Content-Type: application/octet-stream` **and** carry a custom header (`X-DP-Upload: 1`, with the file name in `X-DP-Name`, URL-encoded). A web page on another origin cannot send a custom header without a preflight, and this server refuses preflights, so a cross-site page still cannot upload. (A multipart form would not be safe: a page can post one without asking.)
   - the global 5 MB limit and the JSON-only check skip this one route and nothing else; the route has a 10 MB limit and the Host and Origin checks still apply; uploading needs the `attach` permission;
   - the server reads the bytes, works out the type itself from the first bytes, and ignores any type the client claims;
   - the file is written to a temporary name in the same folder and renamed once checked, so a half-written upload never appears.
4. **Types, and how each opens.** The owner wants a file to open directly from the project. Everything is stored in the project folder and opened through dp's own server, so there is nothing to find on disk.
   - **Images:** PNG, JPEG, GIF and WebP show in the page (thumbnail, then a larger view on click).
   - **PDF:** opens in a browser tab, from dp's address, served as `application/pdf` with `nosniff`. (The security review decides: if a PDF cannot be served this way safely, it downloads instead.)
   - **Text, Markdown, CSV and JSON:** shown in a dialog as plain text (the page sets the text with `textContent`, never as HTML).
   - **Office files** (docx, xlsx, pptx): download.
   - **Refused:** SVG, HTML, scripts, archives, executables and anything else. SVG is refused, not downloaded, because a saved SVG can run script when opened.
5. **Serving.** `GET /api/attachments/<hash>` always sends `X-Content-Type-Options: nosniff`. Images are served with `Content-Security-Policy: sandbox; default-src 'none'` and shown only through an `<img>` tag. A PDF is served inline as above. Text types are fetched by the page and shown as text. Office files get `Content-Disposition: attachment`. The type sent is the one the server worked out, never the client's.
6. **Who may attach** (owner, C4).
   - **`attach` is a permission of its own** (it writes to disk), in the default bundle of every preset role that holds `comment`, and a project can give it to any role.
   - A person with `attach` can attach to a comment. To a decision, a note or an object, they also need the permission to edit that thing (`edit` on main, `draft.edit` in a draft).
   - The route gets a `ROUTE_RULES` entry for `attach`. Because an upload writes to the disk, the limits in item 7 matter.
7. **Limits.** 10 MB per file; a total cap per project (proposal: 500 MB, a warning at 80%); an allowlist of types; a limit on uploads per minute for one session. A breach is a `ModelError` with the reason. Files live in a git repository, so large totals make it heavy: `dp check` says so, and a person with `edit` can remove files.
8. **Orphans.** `dp check` warns about files that nothing references. A person with `edit` removes them; a person can remove their own attachment from their own comment (deleting a comment follows REC-01: the author, or `comment.moderate`). A file that is referenced is never removed.
9. **Markdown.** Wave 2's renderer gains `![alt](attachment:<hash>)`, which resolves only to a stored attachment. It never loads a remote image: no tracking, no request leaving the machine.
10. **BMO** (screen parity, COD-11).
    - **Always in the pack:** every attachment on the scope, listed with name, type, size, who and when.
    - **Text files** (txt, md, csv, json): their content goes in as a data block, through redaction and the pack's budget, like a code file. The manifest says "included" or "left out: budget".
    - **Images, PDFs and Office files:** listed only. dp cannot look inside them for secrets, so COD-03's rule keeps their contents out. The manifest says "N attachments, contents not sent".
    - **A local reference** is listed by file name. BMO reads that file only when the person picks that one file for one run (text only, masked, previewed and hashed); the pick is a button on the reference. Nothing else ever reads it.
    - `dp context` does the same.
11. **Static export.** By default an export lists each attachment by name and path and leaves the files out (the option that includes them is named in [Wave 21](wave-21-static-export.md)). Attachments referenced by exported objects only.
12. **Reference a file on this computer** (owner, Q3.5), so a large file need not be copied, and **open it in the system's default app with one click** ("if I click a PDF it opens in Adobe Acrobat, a .xls in Excel").
    - **Storing.** Beside "Upload" in every attach widget there is "Reference a file on this computer". It stores the path (the `local:` kind Wave 3 builds for decision links): an absolute path or one starting with `~/`. It appears in `dp.attachments` as `{local, name, by, at}` beside uploaded entries `{hash, …}`.
    - **Not read by dp.** dp does not read, copy, hash or upload the file. BMO reads it only when the person picks that one file for one run (item 10). A path in git only helps on that machine, and shows a user name unless written with `~/`.
    - **Opening.** A web page cannot open `file:` links, so dp's server asks the operating system to open the file, the way the CLI already opens the browser (`openBrowser`, `src/cli.ts:125-134`: `open` or `xdg-open`, with an argument list). **One click on the file name opens it**, with no dialog. Because a link's label can say anything, **a link whose label differs from its path always shows the path beside the label**. The route is a POST with its own `ROUTE_RULES` entry (`open-local`).
    - **Limits** (the security review decides). A repository from someone else must not be able to start a program on the reader's machine, so:
      - only when the server runs on this machine and the request comes from it (`isLoopback`, `src/core/hosts.ts`). On a hub or a remote server the button is Copy path only, because "open" would open the file on the server's computer;
      - only these document and image types: pdf, doc, docx, xls, xlsx, ppt, pptx, csv, txt, md, rtf, png, jpg, gif, webp, plus types a person with `people.manage` adds for the project. **A built-in never list cannot be overridden:** programs, scripts, shortcuts, `.app` bundles, `.html`, `.svg` and macro-enabled Office files (xlsm, docm, pptm);
      - the path is resolved first (symlinks followed) and the **real** file's type is checked, and it must be a regular file that exists;
      - the opener is started with an argument list and never a shell;
      - the cross-site rule of item 3 applies: a custom header, no preflight;
      - the opener is `open` on macOS and `xdg-open` on Linux; dp supports no other system.
    - **Permissions.** Anyone who can open the project may open the file (the server is on their own machine); whoever may edit the thing may add or remove a reference.
13. **UI.** An attach button in the comment composer, the note editor, the sticky note editor, the decision editor and the diagram and object panels; paste an image from the clipboard; a thumbnail strip; click opens an image in a dialog; other files download; a referenced local file has Open (one click, path beside a differing label) and Copy path. Reachable by keyboard; every image has a name used as alt text.
14. **Code files, original and planned**.
    - **Both open in dp**, labelled: "Original (code folder), read-only" and "Planned change in draft X". A **compare view** shows the two side by side.
    - **"Open in your editor"** is offered for an original on this machine, for text types only; a file whose type is on the built-in never list (for example a shell script) gets no such button and stays in dp's viewer.
    - **dp no longer edits real code files on main.** The routes and buttons that write a real code file on main are removed. Planned code edits inside a draft stay, and are written when the draft is applied (needs `code`).
    - The open route serves the code root as a second allowed base.

## Determinism

| Output                                                            | Class                                           |
| ----------------------------------------------------------------- | ----------------------------------------------- |
| The store, type checks, caps, orphan check                        | computed                                        |
| What goes to BMO from attachments (the list, redacted text files) | computed; BMO's answers about them are proposed |

## Owner answers

- **C4:** people with `attach` can attach (the permission is in the default bundle wherever `comment` is).
- **Q3.5:** also allow a reference to a file on the user's own machine, so nothing is duplicated (item 12). **Follow-up:** one click opens it in the system's default app, with the limits in item 12 (SEC-03): a label that differs from the path shows the path beside it; an allow-list of document and image types plus types added by `people.manage`; a built-in never list.
- **Open in the default app** is confirmed over "Copy path only"; Copy path only is the fallback on a server that is not on the reader's machine and, if the security review finds the route unsafe, everywhere (the stop condition below still applies).
- **Screen parity:** BMO can reach everything a person can see. For attachments that means they are listed, text files' content goes in redacted, and images, PDFs and Office files are listed only (item 10, COD-11), because dp cannot scan those files for secrets. A file outside dp is read only when the person picks that one file for one run.
- **Code files:** original and planned both open in dp, labelled, with a compare view and "Open in your editor" for originals; dp no longer edits real code files on main (item 14).
- **At the start of the run (2026-12-19):**
  - **Parts.** The wave runs in two parts, each its own branch, PR, code review and security review: **16a** builds the store, upload, references, the UI, Markdown images, BMO and the export listing; **16b** builds local-file references with "open in the default app" (item 12) and code files (item 14). Only 16b closes the wave.
  - **Added open types** (item 12) are kept in `.dp/open-types.json` on the reader's machine, outside git, so a repository from someone else can never widen what opens there.
  - **Static export** (item 11): names and paths only. `--with attachments` stays "not available yet" and moves to [Wave 21b](wave-21-static-export.md).
  - **Roles files already accepted** do not gain `attach` by themselves (the accept step of SEC-04 stays). The presets and projects without a role file get it at once; `dp check` and the People page say when no role of a project holds `attach`, and how to add it.
- **C5:** up to 10 MB per file. Files are stored locally in the project and open directly from it. This needed a raw upload route with its own cross-site rule (item 3); that design and the PDF-inline choice go to the security review.

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### ★C4. Who may attach images and files?

**Analysis.** Attaching writes a file to the repository's disk. A text comment is a few kilobytes; an upload is up to a file cap.

**Options**

1. Whoever may comment may attach to a comment. Others attach where they may edit.
2. As option 1, but a person needs a separate permission.
3. Only people who edit, and only in drafts for those who edit in drafts.

**Recommended.** Option 2, with a per-project size cap.

**Owner's thinking:** Anyone can attach files, up to 10 MB per file, and files must be stored locally so dp can pull them up directly.

**Applied.** Option 1, expressed as the `attach` permission: it is in the default bundle wherever `comment` is, and a project can give it to any role; where someone may edit a thing, they attach to it. Files are stored in `architecture/attachments/` and opened through dp's own page (images in the page, PDFs in a tab, text in a dialog, Office files download). See C5.

### C5. Which file types, and how big?

**Recommended.** Images shown inline: PNG, JPEG, GIF, WebP. Download only: PDF, text, Markdown, CSV, JSON, Office files. SVG, HTML, scripts and archives refused. About 3.5 MB per file, because a file is sent as base64 inside the 5 MB request that also keeps other websites out. Do you need larger files, such as a 20 MB specification PDF? That needs a different upload route and its own security review.

**Owner's thinking:** (see C5; applied together)

**Applied.** 10 MB per file instead of 3.5 MB. That cannot go as base64 inside the 5 MB JSON limit, so [Wave 16](wave-16-attachments.md) now uses a raw upload route with its own limit and its own cross-site rule (a custom header that another website cannot send without a preflight, which dp refuses). Other limits: a per-project total (proposal 500 MB) and an upload rate limit, because people with `attach` write to disk.

## Stop and ask if

- The raw upload route cannot keep the cross-site rule (custom header, no preflight) in the real server, or the security review finds a way around it. Then fall back to base64 in JSON with a lower file cap, and ask the owner.
- A PDF cannot be opened inline safely: it downloads instead (say so in the review file).
- A cap above 10 MB per file is wanted.
- SVG or HTML must be shown inline.
- The security review finds the "open in the default app" route unsafe (a file type that can start a program, a symlink or path trick). Then ship Copy path only and tell the owner.
- A file type outside the open allowlist is wanted (a person with `people.manage` adds it per project; a type on the never list is never allowed).
- Editing real code files on main is wanted again.
- The contents of an image, PDF or Office file must go to BMO. That needs a vision-capable model and a decision about content dp cannot scan for secrets.

## Steps and agents

| #   | Step                                                                                                                       | Agent · model            | Files                                                                                                                                                                                                      | Done when                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor                                                                                                                  | Explore · Haiku          | The files in "What exists today"                                                                                                                                                                           | Anchors confirmed or corrected                                                                                 |
| 2   | Store, raw upload route, type checks, serving headers                                                                      | general-purpose · Opus   | `src/core/attachments.ts` (new), `src/server/routes/attachments.ts` (new), `src/server/auth.ts` (the `attach` permission), `src/server/requestProtection.ts` (a per-route limit and exemption)             | A forged type, SVG, an oversized file, a path trick and a cross-site upload are all refused; headers are right |
| 3   | References in the model: `dp.attachments`, decision section, comments, diff and merge                                      | general-purpose · Opus   | `src/core/modelEdits.ts`, `decisions.ts`, `comments.ts`, `modelUnits.ts`, `diff.ts`, `merge.ts`                                                                                                            | References round trip, diff and merge; drafts do not copy the store                                            |
| 4   | UI                                                                                                                         | general-purpose · Sonnet | `ui/src/common/` (attach widget, thumbnails, dialog), `panels/`, `pages/DecisionEditor.tsx`, `common/comments.tsx`                                                                                         | The five places attach and show; keyboard reachable                                                            |
| 4b  | Code files: labelled original and planned views, compare view, "Open in your editor"; remove editing of real files on main | general-purpose · Sonnet | `src/core/codeFiles.ts`, `src/server/routes/code.ts`, `ui/src/panels/MultiSelectAndFilePanels.tsx`, `CodePickers.tsx`                                                                                      | Both versions open labelled; no route writes a real code file on main; planned edits in a draft still apply    |
| 5   | Tests (not the authors of 2 to 4)                                                                                          | general-purpose · Sonnet | `tests/unit/attachments*.test.ts`, `tests/browser/attachments.spec.ts`                                                                                                                                     | As listed below                                                                                                |
| 6   | Docs                                                                                                                       | general-purpose · Haiku  | decisions.md, the review file (notes for the release entry, not the CHANGELOG), CONTRIBUTING (security model), CLAUDE.md, README, the demo (an image on a comment, a `local:` reference) and the demo tour | All docs updated                                                                                               |
| 7   | Review                                                                                                                     | main session             | —                                                                                                                                                                                                          | `/code-review` (high) and `/security-review`, both mandatory; findings fixed                                   |

## Required in this wave

- **Routes.** Each new non-GET route has a `ROUTE_RULES` entry (`attach`, `edit`, `open-local` needs `open`); a person without the permission is refused.
- **Hub.** The project's permissions apply. The store is per project. Types added to the allow-list are per project (`people.manage`).
- **Read-only mode.** Nothing uploads; existing attachments still show.
- **Security model.** In CONTRIBUTING: the raw upload route and why it is still safe across sites, the type allowlist, why SVG is refused, the serving headers, what BMO gets from attachments (a list, plus redacted text files; never the contents of images, PDFs or Office files) and why, that dp cannot scan binary files for secrets, the "open in the default app" route with its limits and the never list, and that dp no longer edits real code files on main.
- **Static export.** As item 11: by default only names and paths.
- **File names.** The file names are hashes, so no path from a person's file name ever reaches the disk.

## Tests

- **Store.** Same bytes stored once; a hash path never escapes the folder; the cap and the total cap hold.
- **Upload.** A 10 MB file is accepted; one byte more is refused; a request without `X-DP-Upload`, or with `Content-Type: multipart/form-data` or `text/plain`, is refused; a cross-origin request is refused; a half-sent upload leaves no file.
- **Types.** A PNG named `.pdf` is refused; an SVG is refused; HTML is refused; a JPEG is accepted and served inline; a PDF opens inline (or downloads, if the review says so); an Office file downloads; text shows as text.
- **Headers** on every download.
- **Permissions.** A person with `attach` and `comment` can attach to a comment but not to a decision or note without `edit`; a person without `attach` is refused; `draft.edit` plus `attach` attaches inside a draft; `edit` plus `attach` attaches on main.
- **References.** They show in the change list and `dp diff`, merge three-way, and survive undo.
- **Drafts** do not copy the store; discarding a draft leaves the files, which `dp check` reports as unused.
- **Markdown.** `attachment:` resolves; an `http` image never loads.
- **BMO.** Every attachment is listed. A text file's content is in the pack, redacted, and a secret in it is masked. An image, PDF or Office file's bytes are in no pack. A local reference is listed by name and never read (a test over the context pack and `dp context`).
- **Opening a local file.** One click opens (no dialog); a link whose label differs from its path shows the path beside it; a type added by `people.manage` opens, a type on the never list does not even when added; a path that resolves (through a symlink) to a script, `.app`, `.html`, `.svg` or `.xlsm` is refused; a missing file or a directory is refused; a non-loopback request is refused; a request without the custom header is refused; the opener is called with an argument list (a test with the opener stubbed); on a hub the Open button is not offered.
- **Local references.** A path is stored and shown as text; a relative path or one with control characters is refused; no request touches the disk for it; the pack and `dp context` never contain its contents unless the person picked that one file for one run.
- **Code files.** Original and planned open labelled; the compare view shows both; "Open in your editor" appears for a text-type original on this machine and not for a never-list type; no route writes a real code file on main; a draft's planned edit is written on apply.
- **Browser.** Attach a PNG to a comment and a decision; see the thumbnail; open a PDF in a tab; read a text file in the dialog; download a docx.

## Docs

- **New decision entry:** the attachment store, the raw upload route and its cross-site rule, the type rules, and who may attach (`attach`). COD-11 (screen parity), SEC-03 (opening local files) and the code-file rule are edited where the build differs.
- **The review file** (not the CHANGELOG, which the release change writes): notes for the release entry.
- **CLAUDE.md:** `attachments.ts` and its route module.
- **README:** the collaboration paragraph.
- **docs/determinism.md:** a row.
- **planned_features.md:** note what is left (files over 10 MB, video, per-file permissions, a read-only head-and-tail view of very large code files).

## Out of scope

- Files over 10 MB, video, and audio. Git LFS.
- Sending the contents of images, PDFs and Office files to BMO. Reading text out of an image.
- Per-file permissions.
- Editing an image in dp.
- Opening a referenced file on a hub or remote server (it would open on the server's computer).

## Start prompt

```
Run Wave 16 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-16-attachments.md, and follow them: branch from main as the header says,
run the steps with the agents and models in the table, brief each subagent with files and
line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```

## Part 16a as built

Built on `feat/w16a-attachments` (not merged yet). This part says what exists and where it differs from the design above; the review file is written when 16b closes the wave.

- **Store and upload** (`src/core/attachments.ts`, `src/server/routes/attachments.ts`, REC-07): as items 1 to 5 and 7. Text files (.txt, .md, .csv, .json) share one stored type, `text`, kept as `<hash>.txt` (the name keeps its own extension). Office files are checked inside the zip; zip64, encrypted and macro-enabled files are refused. The hub now passes request bodies on as bytes (an upload as a stream): before, it decoded every body as text, which would have damaged binary files. A route's own Content-Security-Policy is put back after the app's security headers (`ownCsp`).
- **References** (`dp.attachments`, a decision's `## Attachments` section, comments and replies, `attachment:` in Markdown; `src/core/attachmentRefs.ts`): as items 2, 8 and 9. A file counts as in use when main, an open draft or its base, an undo step, a comment, a decision, a note, a sticky note or a reference note refers to it. A file counts as unused (what **Remove unused files** removes and `dp check` lists) only when nothing refers to it and it was stored more than a day ago (`UNUSED_GRACE_MS`), because a file is uploaded before the thing it is for is saved.
- **Code review (high), fixed before the security review:**
  - the name of the person who attached a file is now cleaned the same way wherever it comes from (`cleanAttacher`), so a comment author's typed name can no longer make an entry unreadable and leave its file looking unused;
  - the one-day grace above;
  - with links off (BMO's answers), Markdown images and file links show as plain text and fetch nothing;
  - a sticky note's text typed during an upload is kept;
  - a comment's `attachments` value that dp cannot read is kept as written, a change to it is refused, and its hashes are kept from removal.
- **Security review** (2026-12-19): no finding reached the reporting threshold.
  - Stop condition 1, the upload's cross-site rule: holds. The Host, Sec-Fetch-Site and Origin checks run on the upload as on every POST; its two required headers force a preflight, which dp never answers with CORS headers; and the path the exemption matches is the path the router uses, in a hub as well.
  - Stop condition 2, PDFs inline: safe. dp ships a PDF opened in a new tab from a blob URL (a download where the browser blocks the tab). The direct response carries the sandbox policy and `nosniff`, and the blob's type is always the one the server sent.
  - One item below the threshold (Low) was fixed: a stored file could be attached under a name that does not fit its type (a text file as `fix-build.bat`), and the page saved downloads under that name. Now a name given on attach must end in one of the type's extensions, as at the upload, and the page saves every download under a name that fits the type the server sends (`src/shared/attachmentNames.ts`).
- **BMO** (`src/assistant/packAttachments.ts`): the `attached-files` block (the name `attachments` was taken: it means the code files a prompt sends). A new cite kind `attachment`; PROMPT_VERSION 2.2.0, text templates @5; the ask template's code share went from 0.25 to 0.2 to make room for the block.
- **Export**: names and paths only; `--with attachments` stays refused (owner, 2026-12-19: moved to Wave 21b).
- **Demo**: a sketch on the demo comment thread and `payments-runbook.md` on the Payments Service; `.gitattributes` marks `demo/attachments/**` as `-text`.
- **Public surface** (`tests/fixtures/surface.json`), changed on purpose:
  - the permission `attach` (no longer reserved; in the Architect, Engineer and Viewer presets): the owner's answer C4;
  - the routes `POST /api/attachments` (`attach`), `GET /api/attachments` and `GET /api/attachments/:hash` (`open`), `DELETE /api/attachments/:hash` and `POST /api/attachments/remove-unused` (`edit`, decided on main), and `POST /api/elements/:id/attachments`, `POST /api/relationships/:id/attachments`, `POST /api/diagrams/:key/attachments` (`edit`; adding a stored file also needs `attach`): items 3, 5, 6 and 8;
  - the `dp.*` key `dp.attachments`: item 2.
