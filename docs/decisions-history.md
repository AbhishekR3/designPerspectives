# Decision history

This file records what changed in each decision of [decisions.md](decisions.md) and when, so that anyone can review how a decision came to read as it does. It is grouped by decision, then by date (oldest first). decisions.md itself states only the current decision.

Each decision has a table with the date, and what changed. The first row is the date the decision was made, with its old number and title. The last two rows are the same for every decision: the renumbering from DEC numbers to topic numbers on 2026-11-21, and the review of 2026-12-14 that rewrote decisions.md to the current state only. Rows dated 2026-12-15 record the changes made after the review of that day (permissions per project, linked work removed from 1.0.0, System Testing on by default, and the other answers); decisions without such a row did not change.

**Reading an old text**

- `git show a8d1258:docs/decisions.md` is the version with DEC numbers (DEC-001 to DEC-107), as it stood on 2026-11-20.
- `git show 3038bbe:docs/decisions.md` is the version with topic numbers (PRO-01 and so on), as it stood before the review of 2026-12-14.
- The table "Old DEC numbers" at the end maps one to the other.

**Terms.** "Moved to" means the content is now in another file and no longer a decision entry. "Out of scope" means it is kept in the private `local/` notes (git-ignored). "Planned" means it is in planned_features.md. "Dissolved" means a batch entry whose items went to the entries named. "Not built" marks decided work that is not built yet. Dates in the form "by 2026-11-20" are changes recorded in the text of 2026-11-20 without a date of their own.

The new entries COD-12, COD-13, MOD-16, CAN-12, SEC-08, REC-07, MOD-17, MOD-18, PRO-24, COD-14, COD-15, COD-16, COD-17, MOD-19, MOD-20, REC-06, COD-18, COD-19, MOD-21, PRO-25, CAN-13, DRF-08, MOD-22, CAN-14, MOD-23, COD-20 and PRO-26 are at the end of the decision list (COD-14, of Wave 2b, got its section here on 2026-12-21, and REC-06, of Wave 3, on 2026-12-24).

## PRO-01 - Licence, user model and LLM default

| Date       | Change                                                                                                                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-11 | Decided as DEC-001: Licence, user model and LLM default.                                                                                                                                                                                                               |
| 2026-11-15 | Amended by SEC-04 (DEC-041): sign-in is optional and there are no accounts unless a users file exists; "single user" is read as "no hosted accounts" (the vision's collaboration "from different accounts" means the local users file).                                |
| 2026-11-20 | Settled by PRO-17 (DEC-100): local accounts are the account model for 1.0.0; hosted accounts come after 1.0.0 (planned_features.md A6).                                                                                                                                |
| 2026-11-21 | Renumbered from DEC-001 to PRO-01 (commit 3038bbe).                                                                                                                                                                                                                    |
| 2026-12-14 | Kept and rewritten: the LLM is on by default; many people work on a project through git; the wording "every stage must work without an LLM" and the "local users file" wording were removed.                                                                           |
| 2026-12-15 | Rewritten: the LLM is on by default; many people work on a project through git; the reason is that the project is open source for all types of users. Online collaboration is the planned feature "Hosted accounts and online collaboration" (A6, which takes in A17). |
| 2026-12-30 | Added (Wave 38c): the licences of what is in the page are shown in the app and shipped beside it, and the build stops when the text does not fit. Most of these licences ask for that. Before, the package had only dp's own licence and that of the demo model. |

## PRO-02 - Scope of ambition (from the first design round)

| Date       | Change                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-11 | Decided as DEC-002: Scope of ambition (from the first design round). Status then: accepted, mostly deferred to the backlog. |
| 2026-11-21 | Renumbered from DEC-002 to PRO-02 (commit 3038bbe).                                                                         |
| 2026-12-14 | Moved to product-vision.md (nothing to add); the first design round is history.                                             |

## PRO-03 - Build for our own system first

| Date       | Change                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-11 | Decided as DEC-004: Build for our own system first.                                                                                                                      |
| 2026-11-21 | Renumbered from DEC-004 to PRO-03 (commit 3038bbe).                                                                                                                      |
| 2026-12-14 | Moved to product-vision.md (already quoted there). "Credited in NOTICE" and "another example from the book" were outdated (NOTICE was removed; there is one demo model). |
| 2026-12-15 | The demo credits now lead with "our own model of a made-up bank, built on the C4 model's Internet Banking System example"; the attribution is unchanged.                 |

## PRO-04 - Rethink from scratch toward a usable proof of concept

| Date       | Change                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-13 | Decided as DEC-005: Rethink from scratch toward a usable proof of concept.                                                                        |
| 2026-11-21 | Renumbered from DEC-005 to PRO-04 (commit 3038bbe).                                                                                               |
| 2026-12-14 | Deleted; history only (the planning restart of 2026-11-13). "Stages that each end in something runnable" is how the waves work (waves/README.md). |

## PRO-05 - Version 1.0.0 is software architecture only, with twelve features; releases stay inside 0.5.x

| Date       | Change                                                                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-19 | Decided as DEC-090: Version 1.0.0 is software architecture only, with twelve features; releases stay inside 0.5.x.                                                                                          |
| 2026-11-20 | Release numbering replaced by PRO-11 (DEC-098).                                                                                                                                                             |
| 2026-11-21 | Renumbered from DEC-090 to PRO-05 (commit 3038bbe).                                                                                                                                                         |
| 2026-12-14 | Moved to product-vision.md; the scope text was corrected and the list of twelve features changed.                                                                                                           |
| 2026-12-15 | Linked work is no longer part of 1.0.0; the security lens stays; basic System Testing is on by default and the vision's non-goal is reworded (dp is not an IDE and does not step through a service's code). |

## PRO-06 - Design decisions state their trade-offs

| Date       | Change                                                           |
| ---------- | ---------------------------------------------------------------- |
| 2026-11-11 | Decided as DEC-003: Design decisions state their trade-offs.     |
| 2026-11-21 | Renumbered from DEC-003 to PRO-06 (commit 3038bbe).              |
| 2026-12-14 | Moved to CLAUDE.md (Working rules), where it was already stated. |

## PRO-07 - Reuse the existing GitHub repository

| Date       | Change                                                                        |
| ---------- | ----------------------------------------------------------------------------- |
| 2026-11-13 | Decided as DEC-009: Reuse the existing GitHub repository.                     |
| 2026-11-21 | Renumbered from DEC-009 to PRO-07 (commit 3038bbe).                           |
| 2026-12-14 | Deleted; history only. The repository URL is in CONTRIBUTING's install steps. |

## PRO-08 - Docs for this repository

| Date          | Change                                                                                                                                                                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14    | Decided as DEC-015: Docs for this repository.                                                                                                                                                                                                                                           |
| by 2026-11-20 | The backlog is planned_features.md; the per-stage reviews file reviews.md and the screenshots in reviews/ were removed on 2026-11-20 (the limits it listed are section 31 of manual-test-plan.md; text: `git show 24bbca1:docs/reviews.md`). The naming rule stands (PRO-09 (DEC-029)). |
| 2026-11-21    | Renumbered from DEC-015 to PRO-08 (commit 3038bbe).                                                                                                                                                                                                                                     |
| 2026-12-14    | Moved to CLAUDE.md (Repo notes and Working rules), where every point was already stated.                                                                                                                                                                                                |

## PRO-09 - Research on other tools is allowed; naming them is not

| Date       | Change                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-029: Research on other tools is allowed; naming them is not.                                   |
| 2026-11-21 | Renumbered from DEC-029 to PRO-09 (commit 3038bbe).                                                           |
| 2026-12-14 | Kept and reworded: research on other products is allowed and implied; they are never named in the repository. |
| 2026-12-15 | Kept as a short entry.                                                                                        |

## PRO-10 - CI runs on GitLab, on Linux

| Date       | Change                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------- |
| 2026-11-18 | Decided as DEC-089: CI runs on GitLab, on Linux. Status then: accepted; the pipeline had not run yet.          |
| 2026-11-21 | Renumbered from DEC-089 to PRO-10 (commit 3038bbe).                                                            |
| 2026-12-14 | Moved to CONTRIBUTING.md ("Checks to run": CI is `.gitlab-ci.yml` on Linux with Node 20 and 22, no macOS job). |
| 2026-12-15 | Deleted; the CI note stays in CONTRIBUTING.md.                                                                 |

## PRO-11 - Releases follow SemVer as 0.X.Y, and the changelog lists only what is built and tested

| Date       | Change                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-098: Releases follow SemVer as 0.X.Y, and the changelog lists only what is built and tested.                                              |
| 2026-11-21 | Renumbered from DEC-098 to PRO-11 (commit 3038bbe).                                                                                                      |
| 2026-12-14 | Kept and rewritten: releases follow SemVer as X.Y.Z; the 0.5.0 and 0.6.0 history and the format details were removed (the format stays in CONTRIBUTING). |
| 2026-12-15 | Kept: versions are written X.Y.Z only.                                                                                                                   |
| 2026-12-16 | Added: before 1.0.0 the wave plan's release names are the version numbers (0.6.1 adds features and keeps its name). |

## PRO-12 - MCP server moves to a "Future stage"

| Date       | Change                                                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-020: MCP server moves to a "Future stage".                                                                              |
| 2026-11-21 | Renumbered from DEC-020 to PRO-12 (commit 3038bbe).                                                                                    |
| 2026-12-14 | Out of scope: moved to local/decisions.md (MCP server: future, not scheduled).                                                         |
| 2026-12-15 | Out of scope: the MCP server moved to local/decisions.md; its read-only first step (`dp context`, `dp find`) stays planned for Wave 2. |
| 2026-12-26 | Back in scope and in decisions.md: the MCP server is in 1.0.0 as Wave 36; the agent reads and proposes drafts, for a project or a hub on one computer. |
| 2026-12-28 | OQ-PRO-3 answered: three jobs and their tools only; proposals may remove; the agent has a role and may change the person's drafts; one OK per project on the computer; "Use an LLM" off stops the server; not an MCP client in 1.0.0. |
| 2026-12-29 | Built (Wave 36). Settled by the owner while it was built: two dp processes on one project share a short lock; a draft can be put back to before the agent began, and each of its changes can be edited or taken out alone. A tag that a role's "Cannot see" list names stays out of the agent's reach. |
| 2026-12-29 | Changed (Wave 38a): an agent neither sets nor sees the Deprecated marks of a draft (DRF-08). |

## PRO-13 - Sharing: read-only serve now, static export after the deployment stage

| Date       | Change                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-024: Sharing: read-only serve now, static export after the deployment stage.                                                                 |
| 2026-11-19 | PRO-05 (DEC-090) takes deployment diagrams out of the order before 1.0.0, so "after the deployment stage" no longer gives a date.                           |
| 2026-11-20 | Settled by PRO-17 (DEC-100): the export is built before 1.0.0, as Wave 21; the design stands (a snapshot of the whole model, reviewed before publishing).   |
| 2026-11-20 | Refined by PRO-18 (DEC-102): the whole model is still read, but the export shows the architecture by default and the riskier kinds of data only on request. |
| 2026-11-21 | Renumbered from DEC-024 to PRO-13 (commit 3038bbe).                                                                                                         |
| 2026-12-14 | Merged into PRO-18: the export design is now PRO-18; the "read-only serve now, export later" timing is history.                                             |

## PRO-14 - Stage order after Deployment

| Date       | Change                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-028: Stage order after Deployment.                                                                                               |
| 2026-11-19 | Amended by PRO-05 (DEC-090): deployment diagrams leave the order before 1.0.0.                                                                  |
| 2026-11-20 | Amended by PRO-17 (DEC-100): the static export is Wave 21, no longer the step after deployment.                                                 |
| 2026-11-21 | Renumbered from DEC-028 to PRO-14 (commit 3038bbe).                                                                                             |
| 2026-12-14 | Deleted; history only. Every part of the old order moved (deployment out of 1.0.0, small batch is Wave 27, export is Wave 21; waves/README.md). |
| 2026-12-15 | Deletion confirmed; the entry is gone from decisions.md.                                                                                        |

## PRO-15 - Answers to the open review questions (release 0.4.0)

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-063: Answers to the open review questions (release 0.4.0).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-11-18 | "CI on GitHub" and "install from GitHub only" partly replaced: CI runs on GitLab (PRO-10 (DEC-089)) and had not run yet. The "left in the backlog" items moved to planned_features.md and the waves.                                                                                                                                                                                                                                                                                                                                                        |
| 2026-11-21 | Renumbered from DEC-063 to PRO-15 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-12-14 | Dissolved. Items went to: network bind to SEC-01; hidden code paths to SEC-02; own drafts to SEC-04 and DRF-03; accepted decisions stay editable to REC-04; planned code edits unticked with a branch to DRF-02; palette collapsed at 1280 px to CAN-05; hub security fixes to HUB-04; GitHub link check to WRK-02; comments.json 10 MB cap to REC-01; light theme, rating targets and per-diagram hiding to planned_features.md or waves/README.md; backtracking from traces to local/ideas.md. The rest was already in the target entries or was history. |

## PRO-16 - Answers to the open questions of 2026-11-20 (Part 1 of open-questions.md)

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-099: Answers to the open questions of 2026-11-20 (Part 1 of open-questions.md). Status then: accepted; nothing built, each item named where it would be.                                                                                                                                                                                                                                             |
| 2026-11-21 | Renumbered from DEC-099 to PRO-16 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-12-14 | Dissolved. Q-K1 to Q-K3 (checklist) to REC-05 (the permission to SEC-04, citations of assumptions to REC-04); Q-C1 and Q-C1b (token size, context window) to COD-09 and COD-08; Q-C3 deleted (no change); Q-T4 (saved test cases) to the private local notes (after 1.0.0); Q-O3 (line routing stage 2) to planned_features.md; Q-B6 (one "needs a look" rule) to CAN-10; alternatives and dated facts are history. |

## PRO-17 - Answers to the open questions of 2026-11-20, part 2 (D1, D2, D5, D7, D9, D15)

| Date       | Change                                                                                                                                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-100: Answers to the open questions of 2026-11-20, part 2 (D1, D2, D5, D7, D9, D15). Status then: accepted; the documents were written, the code items not built.                                                                                                                |
| 2026-11-21 | Renumbered from DEC-100 to PRO-17 (commit 3038bbe).                                                                                                                                                                                                                                            |
| 2026-12-14 | Dissolved. D1 (export timing) merged into PRO-18 and Wave 21; D2 (accounts) to PRO-01 and SEC-04; D5 (opening a local file) stays in SEC-03; D7 (release process) and D9 (shared working tree) are in CONTRIBUTING.md and CLAUDE.md; D15 ("needs a look") to CAN-10; alternatives are history. |

## PRO-18 - The static export: release, defaults, shapes and hubs (D16 to D19)

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-102: The static export: release, defaults, shapes and hubs (D16 to D19). Status then: accepted, not built (Wave 21).                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-11-21 | Renumbered from DEC-102 to PRO-18 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-12-14 | Kept and rewritten (and now the home of PRO-13): defaults corrected (comments, costs and local paths are in); hub export (D19) moved to planned_features.md; release number and alternatives removed.                                                                                                                                                                                                                                                                                                                                                           |
| 2026-12-15 | Changed: the folder export (Wave 21a) is built early, the single file and CI examples (21b) late. Defaults in: model, diagrams, notes, decisions, comments, costs, links, owners, run addresses, local paths (not files), library, key code, findings, contracts. Out by default: attached files, code files, checklist, import review, BMO runs. No linked-work option (linked work is removed). When a project has hiding rules, `--as ROLE` is required and the report names the role. One project per export; a whole-hub export is a planned feature (A9). |
| 2026-12-18 | Changed: the export's snapshot is one version (the model on disk or `ref:` a commit, never a draft) built by the real app; `dp export html` takes `--model main\|ref:<git ref>` (a flag, not `--version`); a report comes first and the folder is written only with `--yes`; a secret-looking value refuses the export unless each field is named with `--allow-secret-looking`; the `--out` rules (a project subfolder is allowed; not `architecture/`, `.dp/`, the project or code folder, or a parent of either; a link is refused); the date is `--date`, else the commit date for `ref:`, else none; `--with` for attachments, code, import review and BMO runs is refused for now; the folder is built (21a), the single file is not (21b). |
| 2026-12-23 | Built (Wave 6): the snapshot holds the findings of the exported model, with what needs the code, the stored files or the checklist marked as not checked; the report lists the acknowledgements, with who and why, among what may not leave; `--without findings` leaves both out. |
| 2026-12-24 | Changed (Wave 7): the metrics are out by default and `--with metrics` adds them. The owner: "If the user wants metrics they can include it else deafult is to leave it out". Before, the plan had the Metrics page in every export, with no switch. |
| 2026-12-24 | Changed (Wave 8a): the findings of an export are those of the project's own rules (MOD-20); the Rules page and the settings of the rules are not in it. |
| 2026-12-24 | Changed (Wave 31): with `--with checklist` the design reviews are text on the card; reviews of drafts and rows that repeat what is left out are not exported. |
| 2026-12-24 | Changed (Wave 9): the characteristics table is always in the export, compared with nothing, and the report lists the names of the people who set stars (MOD-14). |
| 2026-12-24 | Changed (Wave 11): rows of design reviews about a decision are left out with `--without decisions`. Whether a decision is followed, and BMO's answers, are not in an export. |
| 2026-12-26 | Built (Wave 19): `--as ROLE` makes the export for one role, without what it cannot see. It is required, for the owner too, when a role of the project or of the exported commit has a "Cannot see" list; such a project was refused before. The report says who it is for and how much was left out. |
| 2026-12-27 | Built (Wave 13): `--without contracts` leaves the contracts out; before, the name changed nothing. The marks of who checked what are never in an export. |
| 2026-12-28 | Built (Wave 21b): `--single-file`, `--with attachments`, and example jobs for GitHub Pages and GitLab Pages. New with it: the `--out` rules for one file, the limits (100 MB for one file, 200 MB of attached files), the secret check of attached text files, and what the report says of each file. Decided by the owner on this day: `--with code`, `import-review` and `bmo-runs` stay refused and are planned work (A47). |
| 2026-12-29 | Changed (0.14.0 release walk): who attached a file is left out of an export. The names were in its data, the page did not show them, and the report did not list them. |
| 2026-12-30 | Changed (Wave 38b): the app makes the one-file form too, from the **Download** menu, where dp serves one project to the computer the person sits at, and never in a hub (the terms are in the wave file, from the owner's answers of 2026-12-29). Before, only the command made an export. Settled in the code: a process of its own without dp's keys, one export at a time, the file given once and kept for at most 10 minutes. Changed for both ways: two flagged texts with one name get two names (`NAME#2`), and a name whose ID looks like a secret, or was made from a name that does, holds a part of a hash (`element:hidden-…`), so a job that allowed such a field by its old name needs the new one, once. Corrected: the entry's list of what the report names was short of four kinds, and said that only owners that look like an e-mail address are listed (all are). |
| 2026-12-30 | Changed (Wave 38b): the dialog starts with today as the day of the main model; before, it started with none, as the command still does. A new export right after Cancel waits a moment for the one that was told to end; before, it was refused. |
| 2026-12-30 | Changed (Wave 38c): an export holds dp's typeface as bytes in its script, the Latin letters only, and its help has the entries that need no server. Its page policy is as before. |
| 2026-12-30 | Changed (Wave 38b): a text that may be a secret has the button **Show it**, which leads to the very field, on the owner's wish ("give a button that quickly takes the user to the specific location of that particular secret"); before, its name was a link to the box, line, diagram, decision, note or comment that holds it, and a text of the settings, of the checklist or of a step had none. A tick now stays in the next report while the text is the same; before, no tick did. The dialog remembers the choices until the page is reloaded; before, it forgot them when it closed. |

## PRO-19 - Code import and BMO choices, and the 0.8.0 split (N1 to N15)

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-103: Code import and BMO choices, and the 0.8.0 split (N1 to N15). Status then: accepted, not built; each item named where it is built.                                                                                                                                                                                                                                                                       |
| 2026-11-21 | Renumbered from DEC-103 to PRO-19 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-12-14 | Dissolved. N1 and N3 (skip folders, layered folders) and N6 (readiness report) to COD-02; N2, N4, N5 (entry points, manifests, extension list) to COD-06; N8 (pinned key code that stops matching) to the Wave 6 file; N11 (step badges) to COD-10; N12 and N15 (typed context window) to COD-08; N13 (digests) to COD-13; N14 (assumption work) to REC-05 and REC-04; N7 stays in import-design.md; N9 and N10 are history. |

## PRO-20 - The scope of 1.0.0, item by item (D4, the scope review)

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-104: The scope of 1.0.0, item by item (D4, the scope review). Status then: accepted; the documents were written, hiding System Testing not built (planned_features.md A8).                                                                                                                                                                                                                                        |
| 2026-11-21 | Renumbered from DEC-104 to PRO-20 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-12-14 | Dissolved. B1 (data catalog and data access kept) to HUB-06; B2 to RUN-01 and COD-04; B5 to MOD-14 and MOD-09; B6 to STK-04; B3, B4, B7 (System Testing, traces and the demo services behind a switch) not yet written into RUN-06, RUN-03, RUN-09 (pending); P1 (deployment later) to local/decisions.md; P5 and P6 (Waves 12 and 10 later) to local/ideas.md; P8 (language mix dropped) to COD-06; P9 (metrics CSV) to COD-12. |
| 2026-12-15 | Changed: `dp serve --demo` keeps starting the five demo services (the `--with-system` switch is dropped); the tour gains stops for comments, the checklist, Decisions, the home page and the catalog, and loses the linked-work stops.                                                                                                                                                                                           |

## PRO-21 - A finished wave is replaced by its review file

| Date       | Change                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-105: A finished wave is replaced by its review file. Status then: accepted; a rule for the wave agents, no wave built yet. |
| 2026-11-21 | Renumbered from DEC-105 to PRO-21 (commit 3038bbe).                                                                                       |
| 2026-12-14 | Moved to waves/README.md ("Closing a wave"), where the rule and its steps already were.                                                   |

## PRO-22 - The first release group is split, and Waves 23 to 27 are added from the planned features

| Date       | Change                                                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-106: The first release group is split, and Waves 23 to 27 are added from the planned features. Status then: accepted; documents only.                                              |
| 2026-11-21 | Renumbered from DEC-106 to PRO-22 (commit 3038bbe).                                                                                                                                               |
| 2026-12-14 | Moved to waves/README.md (waves table and "Releases"); unplaced items went to planned_features.md and the "Later features" list in waves/README.md; the context-window text is settled in COD-08. |

## PRO-23 - The second look at the waves: a real-run gate, the context window rule, Waves 28 and 29, moves and the deleted parked waves

| Date       | Change                                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-20 | Decided as DEC-107: The second look at the waves: a real-run gate, the context window rule, Waves 28 and 29, moves and the deleted parked waves. Status then: accepted; documents only.                                                                            |
| 2026-11-21 | Renumbered from DEC-107 to PRO-23 (commit 3038bbe).                                                                                                                                                                                                                |
| 2026-12-14 | Moved to waves/README.md (real-run gate, wave order, Wave 28, release groups); the context window rule to COD-08; the Wave 29 switch to RUN-06 and RUN-09 (pending); the designs of the deleted Waves 10 and 12 to local/ideas.md.                                 |
| 2026-12-15 | Changed: the context window rule. A typed value wins, else one read from a local runtime, else a shipped table of known model ids, else "limit not set" with a warning. When a window is known the digest budget follows it and the pass budget becomes a ceiling. |

## STK-01 - Local web app started by one command

| Date       | Change                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------- |
| 2026-11-13 | Decided as DEC-006: Local web app started by one command.                                          |
| 2026-11-21 | Renumbered from DEC-006 to STK-01 (commit 3038bbe).                                                |
| 2026-12-14 | Kept and rewritten: sign-in is optional (SEC-04); the desktop-app idea was dropped from the entry. |
| 2026-12-15 | Changed: dp supports macOS and Linux only; Windows is not supported (a planned feature).           |
| 2026-12-16 | Added: the npm package ships no sourcemaps (OQ-STK-2, Wave 28a). |
| 2026-12-16 | Added: dp is installed from the `.tgz` file attached to each GitHub release; the git URL with `-g` fails on npm 10 (found by the 0.6.1 install check). |

## STK-02 - All-TypeScript stack

| Date       | Change                                                                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-012: All-TypeScript stack.                                                                                                                                                                              |
| 2026-11-21 | Renumbered from DEC-012 to STK-02 (commit 3038bbe).                                                                                                                                                                    |
| 2026-12-14 | Moved to CLAUDE.md and CONTRIBUTING.md ("Everything is TypeScript"), where it was already stated; the stack and rejected alternatives are development facts. The Python tokenizer fact went to the code-level entries. |

## STK-03 - Built UI is committed

| Date       | Change                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-014: Built UI is committed.                                                                                               |
| 2026-11-16 | Closed by PRO-15 (DEC-063): the built UI stays committed.                                                                                |
| 2026-11-21 | Renumbered from DEC-014 to STK-03 (commit 3038bbe).                                                                                      |
| 2026-12-14 | Moved to CLAUDE.md ("Built UI is committed") and CONTRIBUTING.md. The install channel (git, no npm registry) stays with the PRO entries. |
| 2026-12-15 | Added: a `.gitattributes` line marks `static/` as generated; CONTRIBUTING says to skip `static/` in review.                              |

## STK-04 - Native model file is a Structurizr workspace plus a sidecar

| Date       | Change                                                                                                                                                                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-13 | Decided as DEC-007: Native model file is a Structurizr workspace plus a sidecar.                                                                                                                                                                                                          |
| 2026-11-15 | Amended by HUB-04 (DEC-054): one workspace per folder still holds; a hub serves several folders.                                                                                                                                                                                          |
| 2026-11-21 | Renumbered from DEC-007 to STK-04 (commit 3038bbe).                                                                                                                                                                                                                                       |
| 2026-12-14 | Kept and rewritten: "deployment nodes are kept whole" added; rejected alternatives shortened.                                                                                                                                                                                             |
| 2026-12-15 | Kept: one workspace file for 1.0.0; "two people editing one model" joins the real-run gate; the check with the format's own tools is a 1.0.0 checklist item; `workspace.json` and `designperspectives.json` keep opening from 0.6.0, and dp's own files from the 1.0.0 release candidate. |
| 2026-12-16 | Unknown lens section names (such as `work` from 0.6.0) are kept in the sidecar; the 0.6.0 fixtures are tested (Wave 28a).                                                                                                                                                                 |
| 2026-12-20 | Changed (Wave 27): two additive sidecar keys, a tag group's `description` (at most 200 characters, written only when not empty) and a layout's `lineTechnology` (written only as `false`); an older dp keeps them. |
| 2026-12-24 | Changed (Wave 8a): a third additive sidecar key, `rules`, the rules settings of MOD-20, written only when a project changed something; an older dp keeps it. |
| 2026-12-24 | Changed (Wave 9): `target`, `by` and `date` of a rating row and `category` and `measure` of an entry of the characteristics list are additive. |
| 2026-12-29 | Changed (Wave 38b): a fourth additive sidecar key, `pinned`, the pinned diagrams of HUB-03, written only when there is one; an older dp keeps it. |

## STK-05 - ESLint enforced, Prettier configured but not enforced

| Date          | Change                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-14    | Decided as DEC-034: ESLint enforced, Prettier configured but not enforced. Status then: accepted, built in Stage R; the Prettier part was out of date. |
| by 2026-11-20 | Prettier is enforced: CI runs `npm run format:check` and the code was formatted (release 0.4.0). No decision recorded the change; this note did.       |
| 2026-11-21    | Renumbered from DEC-034 to STK-05 (commit 3038bbe).                                                                                                    |
| 2026-12-14    | Moved to CLAUDE.md (Commands: lint, format:check, CI paragraph). The hook warnings and Prettier history are development notes.                         |
| 2026-12-15    | Deleted; the rule stays in CONTRIBUTING.md.                                                                                                            |

## STK-06 - Files are grouped by area with plain names

| Date       | Change                                                                                 |
| ---------- | -------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-062: Files are grouped by area with plain names.                        |
| 2026-11-16 | Names partly replaced by STK-07 (DEC-066).                                             |
| 2026-11-21 | Renumbered from DEC-062 to STK-06 (commit 3038bbe).                                    |
| 2026-12-14 | Moved to CONTRIBUTING.md ("Rules that surprise people"); the old-path note is history. |
| 2026-12-15 | Deleted; the fold-in rule stays in CONTRIBUTING.md without the entry number.           |

## STK-07 - Repository layout: a short root, one demo folder, one tests folder, readable names

| Date       | Change                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-066: Repository layout: a short root, one demo folder, one tests folder, readable names.                                                                          |
| 2026-11-21 | Renumbered from DEC-066 to STK-07 (commit 3038bbe).                                                                                                                              |
| 2026-12-14 | Moved to CLAUDE.md (config note, repo notes) and CONTRIBUTING.md ("Where the tool settings are"); the rename list is history; the demo's Apache-2.0 credit is in demo/README.md. |
| 2026-12-15 | Kept: the Apache-2.0 text is added to `demo/`; stale paths are fixed when found.                                                                                                 |

## MOD-01 - Groups are model objects

| Date       | Change                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| 2026-11-14 | Decided as DEC-021: Groups are model objects. Status then: accepted, storage open.                           |
| 2026-11-21 | Renumbered from DEC-021 to MOD-01 (commit 3038bbe).                                                          |
| 2026-12-14 | Planned: moved to planned_features.md (Groups entry); not settled, and no groups feature exists in the code. |
| 2026-12-15 | Planned: the Groups entry now holds several dimensions, one group per dimension, each a tree.                |

## MOD-02 - Shared resources are modelled as their own container or system

| Date       | Change                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-023: Shared resources are modelled as their own container or system. Status then: accepted, revisit if it confuses people. |
| 2026-11-15 | Refined by HUB-06 (DEC-055): still no element with several parents.                                                                       |
| 2026-11-21 | Renumbered from DEC-023 to MOD-02 (commit 3038bbe).                                                                                       |
| 2026-12-14 | Kept and rewritten: one parent per element stays.                                                                                         |
| 2026-12-15 | Kept: one parent per element; a "used by" badge and list on shared elements; wording "shared resource (a library or a service)".          |
| 2026-12-20 | Built (Wave 27; the owner's answer Q27.2): the "Used by N" badge shows when three or more software elements use a shared resource (people are not counted, nor a line between an element and its own ancestor), under the lens's Usage section, with the users listed at the top of Incoming in the panel. The rule before, two or more incoming lines of any kind, marked 18 of the 56 demo elements; two or more software users would mark 14. |
| 2026-12-29 | Changed (Wave 38a): the users are listed at the top of the Connections tab of the element panel. |

## MOD-03 - Groups can nest

| Date       | Change                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-025: Groups can nest. Status then: accepted; storage and multiple groups open.                                         |
| 2026-11-21 | Renumbered from DEC-025 to MOD-03 (commit 3038bbe).                                                                                   |
| 2026-12-14 | Planned: merged into the Groups entry in planned_features.md (nesting needs cycle checks).                                            |
| 2026-12-15 | Planned: groups are stored as tag groups whose values can have a parent; one dimension is mirrored into Structurizr's `group` string. |

## MOD-04 - One group per element; tags for other dimensions

| Date       | Change                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-027: One group per element; tags for other dimensions.                                    |
| 2026-11-21 | Renumbered from DEC-027 to MOD-04 (commit 3038bbe).                                                      |
| 2026-12-14 | Planned: merged into the Groups entry in planned_features.md (one group per element is to be revisited). |
| 2026-12-15 | Planned: several dimensions, one group per dimension, each a tree (see the Groups entry).                |

## MOD-05 - Elements can change parent; drafts treat a move as a change to the element

| Date       | Change                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-037: Elements can change parent; drafts treat a move as a change to the element. Status then: accepted, built in Stage P2. |
| 2026-11-21 | Renumbered from DEC-037 to MOD-05 (commit 3038bbe).                                                                                       |
| 2026-12-14 | Kept and shortened.                                                                                                                       |

## MOD-06 - Deployment diagrams come next, on the native Structurizr deployment model

| Date       | Change                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-14 | Decided as DEC-019: Deployment diagrams come next, on the native Structurizr deployment model.                                 |
| 2026-11-21 | Renumbered from DEC-019 to MOD-06 (commit 3038bbe).                                                                            |
| 2026-12-14 | Out of scope: moved to local/decisions.md (deployment diagrams come after 1.0.0); the "nodes kept whole" fact moved to STK-04. |
| 2026-12-15 | Out of scope: deployment diagrams are one local entry, after 1.0.0.                                                            |

## MOD-07 - Deployment first cut

| Date       | Change                                                                  |
| ---------- | ----------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-022: Deployment first cut.                               |
| 2026-11-21 | Renumbered from DEC-022 to MOD-07 (commit 3038bbe).                     |
| 2026-12-14 | Out of scope: merged into the local MOD-06 entry in local/decisions.md. |
| 2026-12-15 | Out of scope: merged into the local deployment diagrams entry.          |

## MOD-08 - Diagram content is computed from the model

| Date       | Change                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-010: Diagram content is computed from the model. Status then: accepted, open to revisit. |
| 2026-11-21 | Renumbered from DEC-010 to MOD-08 (commit 3038bbe).                                                     |
| 2026-12-14 | Kept and shortened.                                                                                     |
| 2026-12-20 | Changed (Wave 27): the element and relationship panels have "Appears in", the diagrams that show the object, computed in the browser by `src/shared/appearsIn.ts`, which mirrors `diagrams.ts` and is tested against `compute()` for every diagram. Flows and connector diagrams are listed, code diagrams are not, and levels the lens hides are left out with a count. |
| 2026-12-29 | Changed (Wave 38a): in the element panel, "Appears in" is a tab, which also lists flows, decisions, sticky notes and checklist items. |

## MOD-09 - A diagram's cost is the cost of what it is about

| Date       | Change                                                                |
| ---------- | --------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-068: A diagram's cost is the cost of what it is about. |
| 2026-11-21 | Renumbered from DEC-068 to MOD-09 (commit 3038bbe).                   |
| 2026-12-14 | Kept; the "used to count" history was removed.                        |

## MOD-10 - Only a missing diagram opens the landscape

| Date       | Change                                                               |
| ---------- | -------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-078: Only a missing diagram opens the landscape.      |
| 2026-11-21 | Renumbered from DEC-078 to MOD-10 (commit 3038bbe).                  |
| 2026-12-14 | Kept; the "used to open the landscape silently" history was removed. |

## MOD-11 - Engineer is the default lens

| Date       | Change                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-13 | Decided as DEC-008: Engineer is the default lens.                                                                                             |
| 2026-11-21 | Renumbered from DEC-008 to MOD-11 (commit 3038bbe).                                                                                           |
| 2026-12-14 | Deleted and merged into MOD-13: "a lens is a default view" and the Engineer default are in MOD-13; business and security presets are Wave 19. |

## MOD-12 - Active lens is remembered per browser

| Date       | Change                                                     |
| ---------- | ---------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-011: Active lens is remembered per browser. |
| 2026-11-21 | Renumbered from DEC-011 to MOD-12 (commit 3038bbe).        |
| 2026-12-14 | Kept; absorbs "one lens per project" from CAN-02.          |

## MOD-13 - Architect and Overview built-in lenses; default lens depends on the model

| Date       | Change                                                                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-038: Architect and Overview built-in lenses; default lens depends on the model. Status then: accepted, built in Stage P2.                                                             |
| 2026-11-21 | Renumbered from DEC-038 to MOD-13 (commit 3038bbe).                                                                                                                                                  |
| 2026-12-14 | Kept and rewritten: Overview is no longer a built-in lens (decided, not built); a lens may hide data by an admin rule (decided, not built); the default lens depends on the role when sign-in is on. |
| 2026-12-15 | Changed: the Overview lens is removed; each role names its default lens (Architect for Architect and Viewer, Engineer for Engineer).                                                                 |
| 2026-12-17 | Built in Wave 26a: Overview is removed; a request for it gets Architect unless the project defines a lens `overview`; the default lens is the role's `defaultLens`. |
| 2026-12-26 | Built (Wave 19): the lenses DevOps, Security and Business. New: a project's own lens with the ID or the name of one of the three takes its place, and the Security lens starts on the characteristic Security where the project has one. |
| 2026-12-27 | Changed (Wave 13): the section `contracts` in Engineer, Architect, DevOps and Security (MOD-21). Lenses that a project saved are not changed. |

## MOD-14 - A dark and a light theme, with overlays for characteristics and cost

| Date       | Change                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-013: Dark theme only, with overlays for characteristics and cost. Status then: accepted; light/dark switch an open question.                                     |
| 2026-11-21 | Renumbered from DEC-013 to MOD-14 (commit 3038bbe).                                                                                                                             |
| 2026-12-14 | Kept and rewritten: 1.0.0 is dark only; the cost overlay is kept; ratings in 0.25 steps (decided, not built). A light theme is planned (no entry text).                         |
| 2026-12-15 | Changed: ratings go in quarter steps (1 to 5); the control takes whole-star clicks plus a number field, and colours follow the nearest whole band; an invalid step is an error. |
| 2026-12-24 | Answers to OQ-MOD-2 and OQ-MOD-3 (word for word in the [review of Wave 9](waves/wave-09-review.md)): who set a rating, and when, is stored, and shows only when a person asks for it (the recommendation was a column of its own); vitality is separate figures, not one number (the recommendation). Decided, not built. The row under "Decided, not built" no longer lists the quarter steps and the number field, which are built. |
| 2026-12-24 | Built (Wave 9): needed stars beside current ones, with a container showing its system's; who set the stars of a row and the day, stored by the server; the table and its comparison computed by the server; expected impacts of decisions (REC-04); hints, vitality figures and the gap overlay `@gap:`; Extensibility in the list of a new project. Still not built: BMO's proposed ratings (Wave 11). Corrected: the entry said an older dp reads a quarter rating as invalid; only 0.6.0 differs, and it cuts the rating to a whole number. |
| 2026-12-24 | Added (Wave 9, after its review): who set the stars stays through a rename of the characteristic; the list takes at most 200 entries and a name is one line of at most 80 characters; a rename onto a name that a decision uses for another, removed characteristic is refused; the dock switches between current stars and the gap. |
| 2026-12-24 | Built (Wave 11): BMO's proposed stars (COD-18), the last part of this entry that was not built. The owner's answer Q11.3 (word for word in the wave's review file): they are accepted row by row. Accepting records the person and the day, and that BMO proposed the stars is not stored. The row under "Decided, not built" is gone. |
| 2026-12-29 | Changed (Wave 32b): a light theme beside the dark one, which follows the computer; a choice under **Settings** is kept in the browser; "1.0.0 is dark only" no longer holds. Colours that people chose are stored unchanged and drawn darker on the light theme where needed. The texts of the dark theme that were hard to read are a little lighter or stand on darker ground (the owner's mark in the walk-through). On the characteristics page stars are set by pointing and clicking in quarters, with no number field, and the gap is in the details of a row instead of a column (the owner's mark too). |
| 2026-12-30 | Changed (Wave 38b): the dialog **Settings** is the one way in to all settings and links to the pages that the person may use (the owner's answer of 2026-12-29: links, and no side list on every page). A person who may change BMO's settings and may not see the credentials gets a page with BMO's settings alone; before, only somebody with both permissions could set BMO in the app. |
| 2026-12-30 | Changed (Wave 38c), from the owner's answers of this day (word for word in the [review file](waves/wave-38-review.md)): dp ships a typeface, Inter; before, the page used the one of each computer. The accent of the theme is the one colour of what is selected and of the focus; before, a selected box was orange, which also means a warning. A page or a dialog has one main button at most. The dots behind a diagram keep their distance at every zoom. Trade-off: the typeface adds about 0.4 MB to the package, because the page of an export holds the Latin letters once more. |

## MOD-15 - A diagram has colour of its own: lines by connection kind, a hue per pipeline, a tint per kind of box

| Date       | Change                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-083: A diagram has colour of its own: lines by connection kind, a hue per pipeline, a tint per kind of box. |
| 2026-11-21 | Renumbered from DEC-083 to MOD-15 (commit 3038bbe).                                                                        |
| 2026-12-14 | Kept; history removed from Why.                                                                                            |
| 2026-12-28 | Added, not built (Wave 37), from the owner's answers of 2026-12-27 (word for word in the wave's review file): a key of everything a diagram draws, and a title and that key on downloaded pictures, with a switch and the day of the download; marks of the app stay out of them. |
| 2026-12-28 | Built (Wave 37): the legend "Colour" is the **Key**, on every diagram, with rows for the boxes, symbols, overlay values, lines, flow, changes and marks that the diagram draws; the switch is named "Colour by kind". What a downloaded picture shows is an entry of its own, PRO-25. The row under "Decided, not built" is gone. |
| 2026-12-29 | Changed (Wave 32b): the colours of boxes, lines and the key are one set for each theme (MOD-14). |
| 2026-12-29 | Changed (Wave 38a): the key holds a second switch, Focus on the selected box, and has rows for the statuses of a draft. |
| 2026-12-30 | Changed (Wave 38c): a diagram that is zoomed out no longer shows everything it holds (CAN-13); the key goes on saying what it draws close up. |

## CAN-01 - In-app dialogs replace browser prompt and confirm

| Date       | Change                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-033: In-app dialogs replace browser prompt and confirm. Status then: accepted, built in Stage R. |
| 2026-11-21 | Renumbered from DEC-033 to CAN-01 (commit 3038bbe).                                                             |
| 2026-12-14 | Kept; "formerly silent failures" and the browser-test rule dropped (the test rule is in tests/README.md).       |

## CAN-02 - Add-and-connect, readable IDs, several boxes, one lens per project

| Date       | Change                                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-035: Add-and-connect, readable IDs, several boxes, one lens per project. Status then: accepted, built in Stage P2. |
| 2026-11-21 | Renumbered from DEC-035 to CAN-02 (commit 3038bbe).                                                                               |
| 2026-12-14 | Kept: Ctrl/Cmd+click adds to the selection (from PRO-15); "one lens per project" moved to MOD-12; history removed.                |

## CAN-03 - A change by hand moves only what it touches

| Date       | Change                                                           |
| ---------- | ---------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-067: A change by hand moves only what it touches. |
| 2026-11-21 | Renumbered from DEC-067 to CAN-03 (commit 3038bbe).              |
| 2026-12-14 | Merged into CAN-06.                                              |
| 2026-12-15 | Merged into CAN-06.                                              |

## CAN-04 - Changing several objects at once is one edit

| Date       | Change                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-072: Changing several objects at once is one edit.                                                                     |
| 2026-11-21 | Renumbered from DEC-072 to CAN-04 (commit 3038bbe).                                                                                   |
| 2026-12-14 | Kept: box colours in the multi-selection panel decided, not built.                                                                    |
| 2026-12-15 | Kept: box colours join the multi-selection panel as one all-or-nothing edit; the page tells you every edit is saved at once (CAN-12). |
| 2026-12-30 | Corrected: the row under "Decided, not built" is gone, because the box colours were built in 0.6.1. |

## CAN-05 - Layout is built from rows that wrap, with measured insets; the canvas keeps a minimum width

| Date       | Change                                                                                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-042: Layout is built from rows that wrap, with measured insets; the canvas keeps a minimum width. Status then: accepted, built in Stage P5.                        |
| 2026-11-21 | Renumbered from DEC-042 to CAN-05 (commit 3038bbe).                                                                                                                               |
| 2026-12-14 | Kept: the Add palette starts collapsed on a narrow canvas (from PRO-15); thresholds named as constants.                                                                           |
| 2026-12-15 | Changed: the screen-size limits move into one limits file and CSS variables with a tuning panel for development; page chrome is relative and clamped, diagram units are absolute. |
| 2026-12-20 | Built in Wave 32a: the limits in one file (`ui/src/layoutLimits.ts`) with the window-size rules as attributes on `<html>` and CSS variables, clamped default panel widths, and a tuning panel under `npm run dev`; nothing on screen changed. |
| 2026-12-23 | Changed: Alt+Left and Alt+Right (back and forward) also go first to the app while the tuning panel has the focus. |
| 2026-12-26 | Changed (release walk of 0.12.0): the diagram is also fitted when another lens is chosen, because a lens can open the dock over the lowest boxes; a person who moved or zoomed the view keeps it. Fitting stops at 125%. |
| 2026-12-29 | Changed (Wave 32b): `data-compact` applies below 1100 px, no longer at 1100; window rules that never applied are removed or work by the width of the canvas or the height of the window; Rules and the guided import go by the width of the canvas area too, as Decisions and Talk it through already did; a flow is fitted beside its card when that draws it larger. The Add list and the details panel start folded at every window size, until a person opens them with their own buttons, which is remembered (the owner's mark in the walk-through); before, both started open in a wide window. |
| 2026-12-30 | Changed (Wave 38c): two limits more in `ui/src/layoutLimits.ts`, the zooms at which a diagram says less (0.65 and 0.40; CAN-13). They can be tried in the tuning panel; a person cannot set them. |

## CAN-06 - Lines use right angles, go around boxes and spread out on each side of a box

| Date       | Change                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-052: Lines use right angles, go around boxes and spread out on each side of a box.                                        |
| 2026-11-21 | Renumbered from DEC-052 to CAN-06 (commit 3038bbe).                                                                                      |
| 2026-12-14 | Kept and rewritten as the one lines-and-layout entry (merges CAN-03, CAN-07 and CAN-08); the question of a next routing stage folded in. |
| 2026-12-15 | Changed: the one entry for lines; CAN-03, CAN-07 and CAN-08 are merged into it.                                                          |
| 2026-12-15 | Changed: whether a further routing stage is needed is decided from real diagrams before 1.0.0 is published (a release checklist item).   |
| 2026-12-20 | Changed (Wave 27; the owner's answer Q27.1): each diagram has a "Technology on lines" setting, on by default, stored as `layouts[<diagram>].lineTechnology: false` only when off. The plan asked for off by default, which would have hidden the technology on every existing diagram, because dp has drawn it on every line since the first proof of concept. A lens's "Show type and technology" stays a box setting. |

## CAN-07 - Default line shape per diagram, lanes, and Make room / Spread out

| Date       | Change                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-061: Default line shape per diagram, lanes, and Make room / Spread out.                        |
| 2026-11-21 | Renumbered from DEC-061 to CAN-07 (commit 3038bbe).                                                           |
| 2026-12-14 | Merged into CAN-06 (default line shape, lanes, Make room and Spread out); the demo measurements were history. |
| 2026-12-15 | Merged into CAN-06.                                                                                           |

## CAN-08 - Lines can be shaped by hand, and near-straight lines are straight

| Date       | Change                                                                                 |
| ---------- | -------------------------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-071: Lines can be shaped by hand, and near-straight lines are straight. |
| 2026-11-21 | Renumbered from DEC-071 to CAN-08 (commit 3038bbe).                                    |
| 2026-12-14 | Merged into CAN-06 (hand-shaped lines).                                                |
| 2026-12-15 | Merged into CAN-06.                                                                    |

## CAN-09 - The UI applies only the newest response and rechecks the model on window focus

| Date       | Change                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-039: The UI applies only the newest response and rechecks the model on window focus. Status then: accepted, built in Stage P3. |
| 2026-11-21 | Renumbered from DEC-039 to CAN-09 (commit 3038bbe).                                                                                           |
| 2026-12-14 | Kept; "ticket" replaced by plain words.                                                                                                       |
| 2026-12-29 | Changed (0.14.0 release walk): a check that waited for a field or a dialog is made when that is over. Before, it was dropped until the window got the focus again. |

## CAN-10 - "Needs a look" is one rule, and a proposed decision is part of it

| Date          | Change                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| 2026-11-16    | Decided as DEC-079: "Needs a look" is one rule, and a proposed decision is part of it.                     |
| by 2026-11-20 | PRO-16 (DEC-099) aligns the home page list with the badge (proposed decisions included); not built.        |
| 2026-11-21    | Renumbered from DEC-079 to CAN-10 (commit 3038bbe).                                                        |
| 2026-12-14    | Kept: one rule for the badge, the filter and the home list; the home list alignment is marked "Not built". |

## CAN-11 - A bell with what waits now and what was shown earlier

| Date       | Change                                                                     |
| ---------- | -------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-080: A bell with what waits now and what was shown earlier. |
| 2026-11-21 | Renumbered from DEC-080 to CAN-11 (commit 3038bbe).                        |
| 2026-12-14 | Kept: the reload warning is decided, not built.                            |
| 2026-12-15 | Changed: every form with a Save button shares one unsaved-work guard.      |
| 2026-12-21 | Changed (Wave 34): a "Since you looked" part above "Now"; opening the bell clears its count and rows stay until dismissed or cleared; the browser keeps the "seen" record, the server nothing; "nothing is stored" no longer holds. |
| 2026-12-23 | Changed (Wave 6): "Now" also counts the warnings nobody acknowledged and opens the Findings page. A notice kind for new findings in "Since you looked" is not built. |
| 2026-12-24 | Changed (Wave 8a): the number of findings leaves out the empty fields (the owner's answer, MOD-16) and takes in the findings of a rule the project made a problem (MOD-20). |
| 2026-12-27 | Changed (Wave 13): a notice kind for contracts that changed (MOD-21), for the owner of the part that uses the contract, or for everybody where it has none. |
| 2026-12-29 | Changed (Wave 32b): Escape works on the Import page, the guided import and Talk it through too, and not while a character is being composed; the New decision form is guarded; what a refused save of a table row or a name on the diagram had is offered to copy; the log of the bell is emptied at a sign-out. |
| 2026-12-30 | Changed (Wave 38c): the title names the help card, which was there before and had no entry here. The card has six entries in place of one long text, stands on the pages of a hub too, and Escape goes one step back in it. "Report a problem" opens the project's issues on GitHub with two lines filled in, the owner's answer of this day (word for word in the [review file](waves/wave-38-review.md)); dp sends nothing. New: the notice that the server runs another version of dp, and the guard of the open part of a decision. The row under "Decided, not built" is gone: the shared guard was built in 0.6.1. |

## DRF-01 - Drafts are folders with a base copy; applying is a three-way merge

| Date          | Change                                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-14    | Decided as DEC-016: Drafts are folders with a base copy; applying is a three-way merge.                                                                                                                |
| by 2026-11-20 | A rebase of a draft, a merge editor and an undo of an apply that brings the draft back are planned (Wave 18). PRO-15 (DEC-063) chose "one pull request per change" for the repository, not for drafts. |
| 2026-11-21    | Renumbered from DEC-016 to DRF-01 (commit 3038bbe).                                                                                                                                                    |
| 2026-12-14    | Kept: decision records added to the merge units; Wave 18 items as "Not built"; sibling-order detail dropped.                                                                                           |
| 2026-12-24    | Changed (Wave 8a): a preset and a changed rule are merge units of their own; rules settings that are not as dp writes them are one unit. Sticky notes (Wave 2) and acknowledgements (Wave 6), which are units too, are added to the list. |
| 2026-12-24 | Changed (Wave 9): the same stars set on both sides are no conflict, although who set them differs (MOD-14). |
| 2026-12-25 | Built (Wave 18): a draft can be updated from main (main's, the draft's or keep both at each conflict), and undoing an apply brings back the draft, the code files that nobody changed since and the deleted comments; nothing of the entry is left as not built. The owner's answers of this day: keep both covers different fields, joined lists and two objects with the same ID; the words are "Update from main…"; the copy for undo is on disk, the last 5 applies and at most 30 days; undo brings the comment threads back and redo leaves them. |
| 2026-12-25 | Changed (Wave 17a): an apply that writes code files, and undoing or redoing one, is refused while dp runs git in that repository (DRF-07). |
| 2026-12-26 | Changed (Wave 19): for a person whose role has a "Cannot see" list, apply, update, undo and redo work on what they see and are refused when they would touch a hidden part; for everybody, a step that loses a tag which a role's list names is refused. |
| 2026-12-27 | Changed (Wave 13): what was checked of a contract is a merge unit of its own (MOD-21); when both sides checked, the draft's stays. |
| 2026-12-29 | Changed (Wave 36): every save takes the project's lock, so two dp processes lose nothing of each other. An apply is refused when main or the draft is not what its preview showed. The view that dp stores when somebody first opens a diagram is no conflict any more. |
| 2026-12-29 | Changed (Wave 32b): Undo and Redo of an apply are not offered to a person without `draft.apply`, and say why. |
| 2026-12-29 | Changed (Wave 38a): an apply can make follow-ups for what the draft marks Deprecated, its undo takes them back, and what a preview showed includes the marks. |
| 2026-12-29 | Changed (Wave 38b): a pinned diagram is a merge unit of its own (HUB-03). |

## DRF-02 - Apply writes code first, then the model, with rollback

| Date       | Change                                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-14 | Decided as DEC-032: Apply writes code first, then the model, with rollback. Status then: accepted, built in Stage P1.                                                                                                                                              |
| 2026-11-21 | Renumbered from DEC-032 to DRF-02 (commit 3038bbe).                                                                                                                                                                                                                |
| 2026-12-14 | Kept: the title and text now say when it applies (a draft with planned code edits and the apply option ticked) and why code goes first; "the option is unticked when the draft has a branch" and "planned code edits have no undo history of their own" folded in. |
| 2026-12-15 | Kept: code first, then the model; the entry says why.                                                                                                                                                                                                              |
| 2026-12-19 | Built (Wave 16b): no route writes a code file on main (the `writeCode` flag is gone and the `code` permission means planning edits in a draft); the code viewer is labelled (original, planned change, planned deletion, earlier version from git); a draft file with a planned edit has Planned change, Original and Compare tabs; "Open in your editor" opens the code folder's source or data file in the computer's text editor. |
| 2026-12-21 | Changed (Wave 5a): "Open in your editor" refuses a file in the project's own folders (SEC-02). |
| 2026-12-25 | Changed (Wave 18): undo and redo of an apply write code files too, only those that still hold what the step before left in them (DRF-01). |

## DRF-03 - Drafts record an author and show how far main has moved

| Date       | Change                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-040: Drafts record an author and show how far main has moved. Status then: accepted, built in Stage P3. |
| 2026-11-21 | Renumbered from DEC-040 to DRF-03 (commit 3038bbe).                                                                    |
| 2026-12-14 | Kept: the own-drafts rule (from PRO-15) folded in, in permission words.                                                |
| 2026-12-21 | Changed (Wave 34): `draft.json` records the last change by someone other than the author (`changed: {by, at}`), written only with sign-in on. |
| 2026-12-25 | Changed (Wave 18): updating a draft from main makes main its base, so "main +N" is gone (DRF-01). |
| 2026-12-26 | Changed (Wave 19): a draft with parts a person's role cannot see is listed for them with a fixed text and a stand-in for its ID; they can look at its visible part and not change it. |
| 2026-12-29 | Changed (Wave 36): a draft says that a coding agent changed it and for whom, and keeps a copy from before each run of an agent's changes; each change can be edited or taken out, and the whole run put back. |
| 2026-12-29 | Changed (Wave 38a): `draft.json` holds the Deprecated marks, and a mark on a hidden element makes the draft one with parts a person cannot see. |

## DRF-04 - The model version is chosen per request

| Date       | Change                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| 2026-11-14 | Decided as DEC-017: The model version is chosen per request.                                                 |
| 2026-11-21 | Renumbered from DEC-017 to DRF-04 (commit 3038bbe).                                                          |
| 2026-12-14 | Kept: `ref:` is built ("later" dropped); draft compare with base or main folded in.                          |
| 2026-12-15 | Changed: the picker lists recent versions and compares first, per project; the browser always opens on main. |
| 2026-12-20 | Built (Wave 27): the browser remembers up to five versions and comparisons per project and person, records one only after it has loaded and never plain main, and lists them first in the Drafts section and the git select. Nothing is opened on its own. |
| 2026-12-24 | Changed (Wave 9): a draft can be compared with another draft (`draft:<id>`), which the server already accepted and the entry did not name. |
| 2026-12-24 | Added (Wave 9): how two drafts are compared on the screen, what Apply says then, and that the comparison ends with a message when the compared draft is gone. |

## DRF-05 - Git versions are read with the git command line

| Date       | Change                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-14 | Decided as DEC-018: Git versions are read with the git command line.                                                           |
| 2026-11-19 | Amended by DRF-07 (DEC-091): dp may commit `architecture/`; reading stays read-only.                                           |
| 2026-11-21 | Renumbered from DEC-018 to DRF-05 (commit 3038bbe).                                                                            |
| 2026-12-14 | Kept: states that it applies wherever a version is chosen and where the repository is found; the "amends" history was removed. |
| 2026-12-22 | Changed (Wave 5b): every git command that reads a repository starts in one place with each program a repository's settings could name turned off; dp compares texts itself instead of running `git status` and `git diff`; nothing is downloaded, so a version missing from a partial clone is refused with the advice to clone it in full, and a repository that takes over 20 seconds for one command is left alone for 60 seconds. Trade-off: files over 1 MB, links and files git keeps in another form are not marked as changed. |
| 2026-12-25 | Changed (Wave 17a): dp now writes to git, only to commit (DRF-07), in modules apart from the readers; a folder that only looks like a repository inside the work tree is not used (`safe.bareRepository=explicit`). |
| 2026-12-26 | Changed (Wave 17c): dp also connects to a remote, to ask it and to push, when a person asks (DRF-07), in modules apart from the readers. |

## DRF-06 - History: what each commit changed in the models

| Date       | Change                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-058: History: what each commit changed in the models (git read-only). Status then: accepted (keeps DRF-05: git is only read).                  |
| 2026-11-21 | Renumbered from DEC-058 to DRF-06 (commit 3038bbe).                                                                                                           |
| 2026-12-14 | Kept and shortened; hub note on which repository each project's commits come from.                                                                            |
| 2026-12-15 | Changed: a conventional commit message template is the single default (`arch(<project>): <title>`, then why, a change list, the draft id and who applied it). |
| 2026-12-25 | Changed (Wave 17a): the page offers **Commit…** (DRF-07) above the commits, so it no longer says that git is only read. |
| 2026-12-26 | Changed (Wave 17c): each project in git has a line with what is not pushed, **Push…** and **Set remote…**. |
| 2026-12-26 | Changed (Wave 19): a commit that touched a part a person's role cannot see shows "A change with parts you cannot see" in place of its title; author, date, hash and the visible changes stay. |
| 2026-12-30 | Changed (Wave 38c), from the owner's answer of this day (word for word in the [review file](waves/wave-38-review.md)): a commit says in sentences what it changed, the first 8 and the rest on a press, with moved boxes and restyled lines as one line. The server sends up to 100 changes of a commit; before, it was 12. A commit is always open; before, it opened on a press. |

## DRF-07 - dp commits a project's architecture history, a project can have its own repository, and dp pushes on request

| Date       | Change                                                                                                                                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-19 | Decided as DEC-091: dp may commit the architecture folder, on request or when a draft is applied [planned, not built]. Status then: accepted, not built (Wave 17).                                                                                                                         |
| 2026-11-21 | Renumbered from DEC-091 to DRF-07 (commit 3038bbe).                                                                                                                                                                                                                                        |
| 2026-12-14 | Kept: push to the project's own remote and a separable history added; "dp now writes to the repository's history" removed.                                                                                                                                                                 |
| 2026-12-15 | Changed: a project folder can be its own git repository (chosen when it is created); a hub project can have its own code folder; Commit comes first, then Push on request (permission `push`, never forced, refused when the remote has newer commits); commit on apply is off by default. |
| 2026-12-25 | Built (Wave 17a): commit from History and `dp commit`, commit on apply, and the message, with an `Also:` line added to the template; dp writes the change list and the last lines, the title and the why are the person's. Owner's answers: a repository that names programs needs one OK on the computer that runs dp, asked again only when they change, given by a person with `hub.admin` in a browser on that computer or with `dp commit --accept-programs` there (`--also-elsewhere` for the others); catalog copies waiting in `workspace.json` go into a commit a person asked for and are listed under Changes. Also decided: an OK for this computer, and signing with the owner's key, count only for a person with `hub.admin` asking from it; commit on apply counts only where it was switched on; dp names the files it leaves to git and says what a commit holds that it did not ask for; it looks again right before git starts; an unreadable model in the last commit does not stop the repair; BMO's hand-off files are never committed; an apply, undo or redo that writes code waits while dp runs git; a person without `commit` is told no file names; git is kept out of submodules; a file dp keeps out of git but git has is left and named (its removal is committed); dp knows its own commit by the words it gives git for the reflog and says when it cannot tell; Commit… is offered only to holders of `commit`; commit on apply is forgotten when a project's files are deleted or a new project is made in the folder; in a commit rerere and replacement objects are not used; undo leaves the commit. Parts 17b and 17c are not built. |
| 2026-12-25 | Built (Wave 17b): a repository of a project's own, from New project and `dp init --own-history`, with no first commit; the ID in `.git/dp-made` and `gitByDp`; a removal with files takes such a repository only when nothing in it is anyone else's; the OK for a repository's programs is forgotten when dp deletes or remakes it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-12-26 | Built (Wave 17c): push from History and `dp push`. Owner's answers: a repository that also holds code is pushed whole, after the number of other commits is shown and confirmed; a person with `push` proposes an address and a person with `credentials` or `hub.admin`, or `dp push` on the server, accepts it with the saved token, if any; a repository with several projects needs `push` in all of them. Changed: the token goes to git over a pipe from a credential helper of dp's own, not through the environment. Added in the build: the look at the remote before a push, one accepted address per repository on this computer, no token after a hook or with connection settings of the repository's own. |
| 2026-12-26 | Changed (Wave 19): commit and push are closed to a role with a "Cannot see" list; of a commit on apply such a person learns only whether it was made, its hash and the branch. |

## SEC-01 - Request protection for the local server

| Date       | Change                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-030: Request protection for the local server. Status then: accepted, built in Stage P1.                       |
| 2026-11-16 | The frame exception is gone (RUN-05 (DEC-074)).                                                                              |
| 2026-11-16 | A non-loopback `--host` refuses to start unless users exist, or `--read-only` or `--insecure` is given (PRO-15 (DEC-063)).   |
| 2026-11-16 | More loopback listeners exist for System Testing (RUN-06 (DEC-075)).                                                         |
| 2026-11-21 | Renumbered from DEC-030 to SEC-01 (commit 3038bbe).                                                                          |
| 2026-12-14 | Kept: the network-bind rule folded in; "later changes" removed as history; the consequence for framing stated in user words. |
| 2026-12-15 | Kept: the no-frame rule, worded as "open it in its own browser tab".                                                         |
| 2026-12-21 | Changed (Wave 5a): a GET or HEAD to `/api/*` whose Sec-Fetch-Site is `cross-site` or `same-site` is refused with 403 "Cross-site requests are not allowed." (owner's answer); `same-origin`, `none` and no header pass, and the page stays open. A page on another origin can no longer load any API answer. |

## SEC-02 - Hidden paths are off limits

| Date       | Change                                                                                                                                                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-031: Hidden paths are off limits.                                                                                                                                                                                                                                   |
| 2026-11-21 | Renumbered from DEC-031 to SEC-02 (commit 3038bbe).                                                                                                                                                                                                                                |
| 2026-12-14 | Kept: hidden code paths refused when entered (from PRO-15); the 1 MB cap explained.                                                                                                                                                                                                |
| 2026-12-15 | Changed: nothing is written under a dot folder; dot paths are read only from a short list (CI files, `.env.example` and similar, plus entries a person who manages people adds per project) and always masked; `.env` is never read. The 1 MB limit stays, with a clearer message. |
| 2026-12-20 | Changed (Wave 27, built before Wave 5): the 1 MB refusal gives the file's size in bytes and says to edit it outside dp, when opening, when saving in a draft and for a file from a git version (which was shown cut off). The code level and BMO still read the first 1 MB. The allow-list stays with Wave 5. |
| 2026-12-21 | Changed (Wave 5a): the project's own `architecture/` folder and BMO's hand-off folder are not code: the tree, the viewer, the code diagram, search, key code, BMO, the import digest, the import scan, open-local and the coding plan's progress check skip them, by real path, on disk, in a draft and at a git version (owner's answer). The read allow-list stays not built, now named Wave 5b; the entries a person adds will count on this machine only (owner's answer). |
| 2026-12-22 | Changed (Wave 5b): the read allow-list is built. Built in: `.github/` at the top of the code folder and five file names (the CI file, two example settings files, `.dockerignore`, `.editorconfig`). A person with `people.manage` adds up to 50 entries per project, and they count only on the computer that saved them (owner's answer). What checks the model or writes a file for git goes by the built-in list alone (owner's answer). A hidden path is read only under its own real name, read-only and masked, in the code viewer too; a never-list no project can change. A hub's users file is never code. |
| 2026-12-22 | Changed (Wave 33b): the check and the review of an import file skip the project's own folders too; a code path or evidence there reads as missing. |
| 2026-12-23 | Changed: `dp check` warns about a code path into the project's own folders, which no reader of code opens; with `--strict` that warning fails the check. |
| 2026-12-25 | Changed (Wave 17a): git writes `.git` for a commit dp asks for, the one exception to "nothing under a dot folder" beside `.dp/`; the hooks and settings a repository names start only after the OK of DRF-07. |
| 2026-12-25 | Added (Wave 17b): which folders a hub refuses as a code folder, and that the folder is held to the real path that was checked. Limit recorded: a code folder that holds dp's own program is allowed.          |
| 2026-12-26 | Changed (Wave 17c): git also writes `.git` for a push and the remote's address. |
| 2026-12-26 | Changed (Wave 14b): files that git ignores are left out of the search that adds code to BMO's prompts by itself (COD-19). A person's own search and the code of a named object still read them. |
| 2026-12-27 | Added (Wave 13): contract files are never read from a path with a dot name, whatever the lists say (MOD-21). |
| 2026-12-27 | Added (Wave 22): the digests of the code and the file of `dp context --write` are written as plain files only, never through a link, into a folder with a dot or over a text dp did not write; digests leave out what git ignores. |

## SEC-03 - A referenced local file opens in the system's default app, with limits

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-19 | Decided as DEC-095: A referenced local file opens in the system's default app, with limits [planned, not built]. Status then: accepted, not built (Wave 16); the security review could still reduce it to "Copy path only".                                                                                                                                                    |
| 2026-11-20 | "Open" chosen over "Copy path only" as the default (answer D5); "Copy path only" remains the fallback for a server not on the reader's machine and for a flaw the security review of Wave 16 finds in the opener.                                                                                                                                                              |
| 2026-11-21 | Renumbered from DEC-095 to SEC-03 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                            |
| 2026-12-14 | Kept: one click opens (no path dialog); BMO reads the file only when asked; the Windows-path note and the confirmation note removed.                                                                                                                                                                                                                                           |
| 2026-12-15 | Changed: one click opens; a link whose label differs from its path shows the path beside it; document types are a built-in list plus types added per project, and a never list (programs, scripts, shortcuts) cannot be overridden; on Windows only "Copy path" until the opener is tested there; BMO reads a local file only when the person picks that one file for one run. |
| 2026-12-15 | Changed: the file opener uses `open` on macOS and `xdg-open` on Linux; the "Copy path only on Windows" rule is gone because Windows is not supported.                                                                                                                                                                                                                          |
| 2026-12-19 | Built (Wave 16b): Open beside Copy path where `dp serve` serves one project on this computer, on macOS and Linux, for a request from this computer; the never list (seven groups) and the built-in list; content, link, execute-bit and macOS "Open with" and alias checks; added types per project in `.dp/open-types.json`, counted only while a record outside every project matches; the limits are written in the entry. Not changed: "Copy path only" everywhere else. |
| 2026-12-23 | Changed (Wave 15a): the path of a file on this computer that a person names in the guided import is no reference in this sense and has Copy path only. |
| 2026-12-23 | Changed (Wave 15b): BMO is told the name of such a file only, and reads it when a person picks it for one direct run of a level or a part (COD-03). |

## SEC-04 - Optional sign-in with three roles; edit rights enforced on the server

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-041: Optional sign-in with three roles; edit rights enforced on the server. Status then: accepted, built in Stage P4.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-11-21 | Renumbered from DEC-041 to SEC-04 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-12-14 | Kept and rewritten as permissions; the 12-hour idle session and 5-failure lock left out of the text (behaviour unchanged); the lens-hiding direction as "Not built"; implementation details (hashing, cookie flags, test rule) moved out.                                                                                                                                                                                                                                                                                                                         |
| 2026-12-15 | Permissions: roles are defined per project (a role is a name, a set of permissions, a default lens and tags it cannot see); a person holds one role per project or none; Architect, Engineer and Viewer become editable presets. Role definitions and hiding rules live in the project and travel through git; who holds which role stays in the users file. A changed definition takes effect after a person who manages people accepts it. Every project and the hub always keep one person who manages people. Hiding is enforced on the server, by tag first. |
| 2026-12-15 | Changed: hiding rules never apply to comments and notes (REC-01).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-12-17 | Built in Wave 26a: 17 project permissions and three hub permissions (held per person); presets; `architecture/roles.json` with the accepted copy `.dp/roles-accepted.json`; the last-manager guard; people and roles routes, `dp roles`, `dp users hub`. Roles have a stable ID besides the name. A corrupt accepted copy fails closed. The page stays planned (Wave 26b). |
| 2026-12-17 | Owner answers to OQ-SEC-1 to OQ-SEC-3: every account name is visible to anyone who holds `people.manage` in a project (roles only for projects they manage); a broken accepted roles copy fails closed; role definitions, `cannotSee` included, are readable by everyone who can open the project. |
| 2026-12-17 | Built in Wave 26b: the People and permissions page (a People tab and a Roles tab, changes shown in words before they are sent, "What can I do here?", the accept panel, a bell notice for role definitions changed on disk); no new route or command. |
| 2026-12-22 | Changed (Wave 5b): `people.manage` also covers the hidden paths dp may read (SEC-02): `PUT /api/code/dot-paths`. |
| 2026-12-22 | Changed (Wave 33a): removing a person also deletes their stored BMO conversations (COD-09). |
| 2026-12-25 | Changed (Wave 18): updating a draft from main follows the draft right; undo and redo of an apply need `draft.apply` as well as `edit`. |
| 2026-12-25 | Changed (Wave 17a): the permission `commit` (Architect in the presets; 21 project permissions); `push` stays reserved. Accepting a repository's programs needs `hub.admin` and a browser on the computer that runs dp. |
| 2026-12-26 | Built (Wave 17c): the permission `push` is granted (Architect only in the presets), no permission name is reserved, and accepting a remote's address takes `credentials` or `hub.admin`. |
| 2026-12-26 | Built (Wave 19): what a role cannot see is left out on the server, on every read, change, export and BMO prompt. The owner's answers: a line to a hidden element is gone and the box says "connects to parts you cannot see" (the entry said such lines show as "hidden"); what needs the whole project is closed to a role with a list; the person is told that parts are left out, and totals say "visible parts only". Settled in the wave: a role with a list does not get `import`, `import.final`, `testing`, `commit`, `push` and `people.manage`; a tag that a list names cannot be renamed or removed; what main hides now is hidden in older versions and drafts too; changing BMO's settings is closed to a person with a list in any project of the hub; `--as ROLE` on four commands; `GET /api/roles` gives a person with a list only their own. |
| 2026-12-27 | Changed (Wave 13): a contract is left out whole when its line, its file, its producer or what holds its data is hidden (MOD-21), and a person with a "Cannot see" list cannot acknowledge a finding about a contract. |
| 2026-12-27 | Changed (Wave 22): the digests of the code are closed to a role with a "Cannot see" list; `dp context --write` takes `--as ROLE`, and its file for a role that sees more than another role must lie outside the project. Fixed: a person whose account or access was taken away while BMO answered still got the answer. |
| 2026-12-27 | Changed (Wave 20): "Talk it through" (COD-13) is open to a role with a "Cannot see" list, made from what that role sees. Nobody can read another person's talk in dp, whatever they may do. |
| 2026-12-29 | Changed (Wave 36): a role can be named for a coding agent also with sign-in off, and an agent's changes are refused when they would show people what their role cannot see. |
| 2026-12-29 | Changed (Wave 38a): the follow-ups of an apply need the permissions of what they make, and a Deprecated mark on a hidden part makes its draft a hidden one. |
| 2026-12-30 | Changed (Wave 38b): the export from the app (PRO-18) is one more area that is closed to a role with a "Cannot see" list. |

## SEC-05 - "No access" to a hub project

| Date       | Change                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-060: "No access" to a hub project. Status then: accepted (amends HUB-07).                        |
| 2026-11-21 | Renumbered from DEC-060 to SEC-05 (commit 3038bbe).                                                             |
| 2026-12-14 | Kept: verified as built; now also states per-project roles (the access half of HUB-07).                         |
| 2026-12-15 | Changed: a new hub project starts from the person's hub-wide role unless the creator picks "only people I add". |
| 2026-12-17 | Built in Wave 26a: a role in the users file is a role ID (any a project defines; one it does not define is no access); hub permissions are held in the `hub` list; "only people I add" stays planned with the page (Wave 26b). |
| 2026-12-17 | Built in Wave 26b: "Only people I add" is the flag `"onlyPeopleIAdd": true` on the project in hub.json (a person with no role of their own there has no access, people added later included) with an entry for the creator, not a `none` per person; refused with sign-in off. |
| 2026-12-22 | Changed (Wave 33a): each new account gets a random `id` in the users file, so a later account of the same name does not get the earlier person's BMO conversations. |
| 2026-12-26 | Changed (Wave 19): a role with a "Cannot see" list stands between a role that sees everything and no access; the hub's pages show each project as the person sees it there, and a route of the hub that needs whole projects is refused to a person with a list in any of them. |

## SEC-06 - Integration credentials: kept by the server, outside git, write-only, optionally encrypted

| Date          | Change                                                                                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15    | Decided as DEC-056: Integration credentials: kept by the server, outside git, write-only, optionally encrypted. Status then: accepted.                                                                                |
| 2026-11-20    | The optional encryption is superseded by SEC-07 (DEC-101); everything else stands.                                                                                                                                    |
| by 2026-11-20 | SEC-07 (DEC-101) makes encryption always on, with a key file dp creates when `DP_SECRET_KEY` is not set; the plain-text trade-offs describe the built state until SEC-07 (DEC-101) is built (planned_features.md A7). |
| 2026-11-21    | Renumbered from DEC-056 to SEC-06 (commit 3038bbe).                                                                                                                                                                   |
| 2026-12-14    | Kept: file modes in plain words; "architects only" became the `admin` permission; the optional-encryption history removed; Test connection added as "Not built".                                                      |
| 2026-12-15    | Changed: each credential has a Test connection button and `dp credentials test NAME`, using free calls only.                                                                                                          |
| 2026-12-16    | Built (Wave 23): Test connection for the Claude API, OpenAI API and Ollama credentials; no hint shown; `credentials` permission, with list and Test allowed on a read-only server; provider list for new credentials. |
| 2026-12-17 | Credentials are managed with the `credentials` hub permission held by the person, not by the Architect role (Wave 26a). |
| 2026-12-22 | Changed (Wave 14a): `openai-compatible` added to the providers of new credentials; its connection test goes to the BMO settings' address only when the settings name that credential. |
| 2026-12-26 | Built (Wave 17c): a git token has a host, saved only with the value, and Test connection asks the accepted address with the token. |

## SEC-07 - Credentials are always encrypted at rest

| Date       | Change                                                                                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-101: Credentials are always encrypted at rest. Status then: accepted, not built (planned_features.md A7).                                                                                                     |
| 2026-11-21 | Renumbered from DEC-101 to SEC-07 (commit 3038bbe).                                                                                                                                                                          |
| 2026-12-14 | Kept: the "existing plain values" migration removed; key backup added; the keychain alternative moved to local/ideas.md.                                                                                                     |
| 2026-12-15 | Changed: values are always sealed, with a key file when `DP_SECRET_KEY` is unset; the four-character hint is dropped; one passphrase-protected backup bundle (key, sealed values, BMO settings) can be written and restored. |
| 2026-12-15 | Changed: the key file path is `$XDG_CONFIG_HOME/dp/`, else `~/.config/dp/`; the Windows path is gone because Windows is not supported.                                                                                       |
| 2026-12-16 | Built (Wave 23): values always sealed, no plain-text fallback; key source order with the key file and its refusals; old plain values sealed on the first writable open; backup and restore with a passphrase; no rekey. |
| 2026-12-17 | Restoring a backup that adds or replaces the BMO settings needs `bmo.settings` as well (Wave 26a security fix). |
| 2026-12-26 | Changed (Wave 17c): the host of a git token is bound into its sealed value and goes with a backup. |

## REC-01 - Comments, ideas and questions live in their own file, open to every role

| Date       | Change                                                                                                                                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-049: Comments, ideas and questions live in their own file, open to every role.                                                                                                                                                                                |
| 2026-11-17 | Amended by REC-02 (DEC-070) for notes on a diagram.                                                                                                                                                                                                                          |
| 2026-11-19 | REC-03 (DEC-092) and COD-11 (DEC-094) (planned) let BMO read comments.                                                                                                                                                                                                       |
| 2026-11-21 | Renumbered from DEC-049 to REC-01 (commit 3038bbe).                                                                                                                                                                                                                          |
| 2026-12-14 | Kept: access as the comment permission; 6,000-character cap (not built); 10 MB cap folded in (PRO-15); mentions and idea-to-draft moved to planned_features.md.                                                                                                              |
| 2026-12-15 | Changed: one file per thread, and dp refuses to write over an unreadable comments file; own threads and replies can be deleted, others' with a moderation permission; the apply dialog offers to delete threads about removed objects; counts and notifications are Wave 34. |
| 2026-12-15 | Changed: comments are visible to everyone who can open the project; a role rule never hides one, and a thread about a hidden element shows "a hidden element" with no name.                                                                                                  |
| 2026-12-21 | Built (Wave 34): notices of new comments and replies, with "seen" kept in the browser and nothing kept by the server; with sign-in off every thread counts except the person's own comments; comment counts in `dp check` and `dp diff` as information lines, never errors; `dp check --json` added. |
| 2026-12-23 | Changed (Wave 6): `dp check --json` has further keys after `comments`: `findings`, `acknowledged`, `stale` and `notChecked` (MOD-19). |
| 2026-12-24 | Changed (Wave 31): a row of a design review can be turned into a comment (REC-05). |
| 2026-12-25 | Changed (Wave 18): undoing an apply brings back the threads it deleted, and redo leaves them. |
| 2026-12-26 | Built (Wave 19): a thread about something that is not in what a person sees comes without its target, as "something that is not in what you can see". The words were to be "a hidden element"; now hidden, deleted and only in a draft read alike. |

## REC-02 - Notes placed on a diagram

| Date       | Change                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-17 | Decided as DEC-070: Notes placed on a diagram.                                                                                 |
| 2026-11-19 | Amended by REC-03 (DEC-092): stickies (planned).                                                                               |
| 2026-11-21 | Renumbered from DEC-070 to REC-02 (commit 3038bbe).                                                                            |
| 2026-12-14 | Kept: stated as the positioned note it is.                                                                                     |
| 2026-12-15 | Changed: a note on or near a box is anchored to its id with an offset; deleting the box frees the note instead of deleting it. |
| 2026-12-15 | Changed: notes are comments, so no role rule hides them; a note on a hidden element shows "a hidden element".                  |
| 2026-12-26 | Changed (Wave 19): a note anchored to a box that a person's role hides is a free note at its stored point for them, and names nothing. |

## REC-03 - Sticky notes are model data, and BMO always reads notes and comments [planned, not built]

| Date       | Change                                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-19 | Decided as DEC-092: Sticky notes are model data, and BMO always reads notes and comments [planned, not built]. Status then: accepted, not built (Wave 2). |
| 2026-11-21 | Renumbered from DEC-092 to REC-03 (commit 3038bbe).                                                                                                       |
| 2026-12-14 | Kept: writers stated as the edit permission; the Overview-lens remark removed.                                                                            |
| 2026-12-15 | Changed: BMO reads comments whose author may edit the model; other threads only when a person picks them.                                                 |
| 2026-12-26 | Built (Wave 19): what a role cannot see is kept out of its prompts with the version they are built from: a sticky note on a hidden object is gone, the words of the others stay. |
| 2026-12-27 | Changed (Wave 20): `POST /api/notes` adds a text under the note of an element or a relationship, so that nobody's note is written over by a copy that a page read earlier. |

## REC-04 - Decision records: one Markdown file per decision, part of the model

| Date       | Change                                                                                                                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-050: Decision records: one Markdown file per decision, part of the model.                                                                                                                                                             |
| 2026-11-21 | Renumbered from DEC-050 to REC-04 (commit 3038bbe).                                                                                                                                                                                                  |
| 2026-12-14 | Kept and cut to the rules that protect the format; "accepted decisions stay editable" folded in (PRO-15); routes, UI and check lists dropped (they are in the code map).                                                                             |
| 2026-12-15 | Changed: the file name `NNNN-slug.md` stays with a topic filter; renumbering on apply is shown; numbers are allocated across main and open drafts; `#` front-matter lines are kept; a new permission lets a person file a proposed decision on main. |
| 2026-12-24 | Changed (Wave 9): a decision can state its expected impact on characteristics (`impacts`, MOD-14). |
| 2026-12-24 | Added (Wave 9, after its review): in a comparison an accepted decision counts as expected only when it is new or expects something else (status, parts or impacts), not when only its words or a characteristic's name changed. |
| 2026-12-24 | Changed (Wave 11): the Compliance section can name a rule of dp's by its ID, and dp then says "Possibly violated" where that rule finds something (the owner's answer C7), for accepted decisions only and without an LLM; `GET /api/decisions/compliance` and "Is it followed?" on the Decisions page. BMO can be asked the same in words (`check-decisions`, COD-18). |
| 2026-12-25 | Changed (Wave 18): updating a draft from main renumbers its decisions as an apply does (DRF-01). |
| 2026-12-26 | Changed (Wave 19; the owner's answer): a decision is hidden from a role when any part it is about is hidden from it. |
| 2026-12-29 | Changed (Wave 38a): applying a draft can propose a decision to retire an element. |
| 2026-12-30 | Changed (Wave 38c), from the owner's answer of this day (word for word in the [review file](waves/wave-38-review.md)): a decision opens as a document and is changed part by part where it stands; before, one form held all fields. A save sends the fields of its part only, and asks when somebody else changed the same part meanwhile. Its history from git stands beside it (`GET /api/decisions/:id/history`), and a role with a "Cannot see" list gets less of it. |

## REC-05 - A checklist next to the model: starter lists, checks dp makes itself, and BMO's questions

| Date       | Change                                                                                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-084: A checklist next to the model: starter lists, checks dp makes itself, and BMO's questions.                                                                                                    |
| 2026-11-20 | PRO-16 (DEC-099) confirms that viewers cannot answer checklist questions and that only the 16 self-checking rules reach `dp check`; decisions may cite assumptions and an item may be marked "wrong" (not built). |
| 2026-11-21 | Renumbered from DEC-084 to REC-05 (commit 3038bbe).                                                                                                                                                               |
| 2026-12-14 | Kept: access as the checklist permission; assumptions, the "wrong" state and citations as "Not built" (Wave 3); CI reach via Wave 8; UI detail dropped.                                                           |
| 2026-12-15 | Changed: the checklist has its own permission per role, one file per item, and a read-only `dp checklist` listing after Wave 8.                                                                                   |
| 2026-12-23 | Changed (Wave 15a): a question of the guided import that a person answers with "I don't know" becomes an item in the section "Import interview"; its text is no typed text, and BMO is told neither the question nor its answer. |
| 2026-12-23 | Changed (Wave 15b): BMO's questions and assumptions are also asked as the last section of the guided import and answered there on the checklist; an answer that made no draft adds them too. BMO's own text goes back to it quoted. One that names a path closed since stays on the checklist for a person, and neither it nor its answer goes into a prompt. |
| 2026-12-24 | Built (Wave 8a): the 16 rules are in the one table of rules (MOD-20) under the same IDs; three are findings through the preset "C4 basics", eleven can be switched on as findings, two are on the checklist only; `dp checklist` lists the items, read-only. Changed (the owner's answer): "Uses" with a number counts as no label here too. What an item shows does not depend on the presets. |
| 2026-12-24 | Built (Wave 31): design review by hand. A review is checklist items with fields added, four verdicts, dp's own result beside each row, comments and follow-ups made from rows, and its own page. The owner's answers: the 12 rows are worded as the problem to look for, the number on the Checklist button leaves rows out, and there is no new top-bar button. Changed from the brief: the list is not a starter list; a "Can't tell" row can be turned into a comment or followed up too; a follow-up is a task of its own. |
| 2026-12-24 | Changed (Wave 11): accepted decisions can be rows of a design review; "Ask BMO about these rows" stands beside them. The owner's answers of this day: "Use this answer" fills one row, which is the person's own once saved, and that BMO proposed it is not stored; BMO also answers dp's list of 12, while rows from findings and rules stay dp's; for the whole model a person picks each part, and the whole model at once is refused. New: a task with BMO's words (`source: "bmo"`), which is no question from BMO and no evidence. |
| 2026-12-26 | Changed (Wave 19): items and rows about something a person's role cannot see, and what the code import asked, are not there for them and in no count. |
| 2026-12-27 | Changed (Wave 20): the starter list "Importing a codebase" has a new last item, "Talk through the system with BMO until you're satisfied.", which only a person ticks. A question of a talk (COD-13) that nobody could answer can become an open task with BMO's words (`source: "bmo"`). |
| 2026-12-28 | Added, not built (Wave 37), from the owner's answers of 2026-12-27 (word for word in the wave's review file): a third starter list, "Clear diagrams", with six items and no rule. |
| 2026-12-28 | Built (Wave 37): the starter list "Clear diagrams". The row under "Decided, not built" is gone. |
| 2026-12-29 | Changed (Wave 38a): applying a draft can make tasks in the section "Follow-ups from drafts", which its undo takes back. |

## HUB-01 - A new project starts empty; the sample model is opt-in

| Date       | Change                                                                                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-036: A new project starts empty; the sample model is opt-in. Status then: accepted, built in Stage P2.                                                                              |
| 2026-11-21 | Renumbered from DEC-036 to HUB-01 (commit 3038bbe).                                                                                                                                                |
| 2026-12-14 | Kept; takes in HUB-02.                                                                                                                                                                             |
| 2026-12-15 | Changed: takes in HUB-02; a "How do you want to start?" step offers code with an LLM, code without one, by hand, by hand with LLM help, the demo, adopting a folder, or a copy of another project. |
| 2026-12-23 | Built (Wave 15a): "How do you want to start?" in the New project dialog and on an empty landscape; a start from code or from a model in a folder uses a folder inside the hub (`GET /api/hub/folders`). Changed: Adopt refuses a folder without a model (`expectModel`), a folder with a link that leads out of it is refused, and a folder that brings its own accepted roles or "not a secret" list asks first (`brought`). |
| 2026-12-23 | Changed: a copy of another project also gets the stored files that the copied model refers to, so that no reference in it is broken; other attached files stay behind. |
| 2026-12-25 | Changed (Wave 17a): a folder whose `.dp/` switches commit on apply on also asks first. |
| 2026-12-25 | Built (Wave 17b): New project also offers the project's own history and a code folder. Changed: a folder that is, holds or is in another project's code folder cannot be a new project's folder. |
| 2026-12-30 | Changed: the demo bank is full. Each container that the bank runs opens to components, and each component to sample code. Four systems that others run stay closed. |

## HUB-02 - New project asks before it uses a model that is already in the folder

| Date       | Change                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------ |
| 2026-11-16 | Decided as DEC-081: New project asks before it uses a model that is already in the folder. |
| 2026-11-21 | Renumbered from DEC-081 to HUB-02 (commit 3038bbe).                                        |
| 2026-12-14 | Merged into HUB-01 (the adopt-after-asking rule is kept; the history is dropped).          |
| 2026-12-15 | Merged into HUB-01.                                                                        |

## HUB-03 - A home page above the diagrams

| Date       | Change                                              |
| ---------- | --------------------------------------------------- |
| 2026-11-15 | Decided as DEC-053: A home page above the diagrams. |
| 2026-11-21 | Renumbered from DEC-053 to HUB-03 (commit 3038bbe). |
| 2026-12-14 | Kept: the one "needs a look" rule stated.           |
| 2026-12-21 | Changed (Wave 34): a project card shows an "N new" pill when the project has notices new to this browser. |
| 2026-12-23 | Changed (Wave 6): the item "warnings from dp check" is now "findings to look at": the warnings nobody acknowledged, with a link to the Findings page. |
| 2026-12-24 | Changed (Wave 8a): that item leaves out the empty fields and counts the findings of a rule the project made a problem, as the bell does (CAN-11); a card is worked out again when the files of the code import change too. |
| 2026-12-26 | Changed (Wave 19): each card, number and list is made of what the person's role sees in that project; such a card says "visible parts only". |
| 2026-12-27 | Changed (Wave 13): the home page reads the contract files of each project (MOD-21) and is worked out again when one of them changes; before, it opened no code file. |
| 2026-12-29 | Changed (Wave 38b): the page shows the pinned diagrams, which are stored with the model, and the diagrams that this browser opened last. The owner's answer of this day (word for word in the wave file): a pin goes into the version shown, like a lens. Settled in the code: a card shows the first 6 pins, the table of projects none, and the pin of a code diagram without code paths stays in the file and is not shown. |
| 2026-12-30 | Changed (Wave 38b): a card shows the first 3 pins in one row; before, the first 6. What was opened last stands above the projects, in one row of as many as fit, with its room kept free from the start; before, it stood below them, with all 8. |
| 2026-12-30 | Changed (Wave 38c): the pages of a hub have the help card; before, only a project had it. Most pages with nothing in them yet show a faded picture of what will stand there. |

## HUB-04 - A hub serves several projects: `dp serve --hub DIR`

| Date       | Change                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-054: A hub serves several projects: `dp serve --hub DIR`. Status then: accepted (amends STK-04).            |
| 2026-11-21 | Renumbered from DEC-054 to HUB-04 (commit 3038bbe).                                                                        |
| 2026-12-14 | Kept: sign-in and visibility stated; hub security fixes folded in (PRO-15); route lists shortened; the roles line removed. |
| 2026-12-15 | Changed: error lines carry the project id and user; `dp serve --log-requests` writes one line per request.                 |
| 2026-12-17 | Added (Wave 26b): a hub.json project entry may carry `"onlyPeopleIAdd": true`; fields dp does not know are kept when it writes the file. |
| 2026-12-20 | Built (Wave 27; the owner's answer Q27.3): error lines written while answering a request name the project (in a hub) and the person; `dp serve --log-requests` writes one JSON line per request to standard error with the route pattern, not the path (paths hold names and IDs); a refused request names the route it asked for; no line holds a value from the path, a query string, a header, a cookie or a body; in a hub, one line per request; intercept points are not logged. The entry said "path" before. |
| 2026-12-25 | Built (Wave 17b): a code folder per project (`codeRoot`), set in New project or in the card's Settings…; single-project commands below a hub use it. Owner's answer on who may choose which folder: "Any, if on this computer", so a folder outside the hub is chosen only in a browser on the computer that runs dp, and `hub.json` can always name one by hand. Added in the build: the record on this computer for a folder that `hub.json` names outside the hub, the confirm for a link and for a shared folder, and that a folder that is gone or leads elsewhere gives no code. |

## HUB-05 - A new hub starts with the demo project

| Date       | Change                                                                                                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-082: A new hub starts with the demo project.                                                                                                                            |
| 2026-11-21 | Renumbered from DEC-082 to HUB-05 (commit 3038bbe).                                                                                                                                    |
| 2026-12-14 | Kept: removing a project is "Not built" (Wave 24).                                                                                                                                     |
| 2026-12-15 | Changed: deleting a project removes the whole folder only when dp created it inside the hub; otherwise only `architecture/`, `.dp/` and a `.git` dp made; the dialog lists every path. |
| 2026-12-25 | Built (Wave 17b): the removal lists and deletes a `.git` that dp made, under stated conditions, with the number of commits shown first; a removal that would take another project's code folder is refused, and no code folder is deleted. Changed: `.gitignore` stays. |
| 2026-12-26 | Built (Wave 17c): the removal says how many commits were never pushed, and the accepted address is forgotten with a repository that goes. |
| 2026-12-26 | Changed (release walk of 0.12.0): a folder that dp made stays when another git repository is in it, when `hub.json` names the folder itself as the code folder, or when dp could not look through it. Before, a repository that a person put in it went with it, and the dialog did not say so. A code folder in `architecture/` stops the removal of the files. |
| 2026-12-29 | Changed (Wave 36): a removal that deletes files, and a new project in a folder, forget the OK for a coding agent there. |

## HUB-06 - Shared elements live once in a catalog; projects keep linked copies; data is listed with who reads and writes it

| Date       | Change                                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-055: Shared elements live once in a catalog; projects keep linked copies; data is listed with who reads and writes it. Status then: accepted (refines MOD-02). |
| 2026-11-21 | Renumbered from DEC-055 to HUB-06 (commit 3038bbe).                                                                                                                           |
| 2026-12-14 | Kept: "who reads and writes" explained as elements, not people; the fields a copy owns listed; "go to the catalog element" as "Not built".                                    |
| 2026-12-15 | Kept: an "Open in catalog" link; copies take only name, description and technology.                                                                                           |
| 2026-12-20 | Changed (Wave 4): readers are shown by R and writers by C, U or D, each with its letters; "several writers" counts every project with C, U or D, legacy writes included (MOD-17). |
| 2026-12-20 | Built (Wave 27): a copy's panel has "Open in catalog" (`#/catalog?e=<id>`; not in the export), the Catalog page focuses that entry, its usage chips name the copy, and the panel says a copy takes the name and description, plus technology for a container or component. |
| 2026-12-27 | Added (Wave 13): for contracts, a line that only deletes is no writer (MOD-21); the catalog counts it as one, as before. |

## HUB-07 - In a hub, roles are per project, and catalog copies follow the catalog automatically

| Date       | Change                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-057: In a hub, roles are per project, and catalog copies follow the catalog automatically. Status then: accepted (amends HUB-04 and HUB-06). |
| 2026-11-21 | Renumbered from DEC-057 to HUB-07 (commit 3038bbe).                                                                                                         |
| 2026-12-14 | Kept: phrased as per-project access with SEC-05's no access; the catalog-copy remark from PRO-15 folded in.                                                 |
| 2026-12-15 | Changed: linked copies are synced only after the project's access check.                                                                                    |
| 2026-12-17 | Built in Wave 26a: the catalog sync runs only for projects the person may open (`/api/hub`, `/api/home`, `/api/catalog/usage`, a project request after its access check). |
| 2026-12-25 | Changed (Wave 17a; owner's answer): "dp does not commit these changes" reads "on its own": copies waiting in `workspace.json` go into a commit a person asked for, and are listed under Changes. |
| 2026-12-26 | Built (Wave 17c): a repository with several projects is pushed only by a person with `push` in all of them, and `hub.admin` when it holds the hub. |
| 2026-12-29 | Changed (Wave 36): an agent's server brings no linked copies in step, because it never writes a main model. |

## COD-01 - Stage B (codebase to model) moves to the Future stage [superseded by 051]

| Date       | Change                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-14 | Decided as DEC-026: Stage B (codebase to model) moves to the Future stage [superseded by 051].                                              |
| 2026-11-15 | Superseded by COD-02 (DEC-051): Stage B was built in 0.5.0.                                                                                 |
| 2026-11-21 | Renumbered from DEC-026 to COD-01 (commit 3038bbe).                                                                                         |
| 2026-12-14 | Deleted; history only. What it called built (component-to-file mapping, the import scan, the code diagram) is in COD-02, COD-05 and COD-06. |
| 2026-12-15 | Deletion confirmed; the entry is gone from decisions.md.                                                                                    |

## COD-02 - Stage B import: BMO, a purpose-built import file, one C4 level at a time, no inferred labels

| Date          | Change                                                                                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15    | Decided as DEC-051: Stage B import: BMO, a purpose-built import file, one C4 level at a time, no inferred labels. Status then: accepted, built in 0.5.0 (refines COD-01).                                             |
| by 2026-11-20 | Read JSON only (`architecture/import/intake.json`), not YAML; the design document moved from `backlog.md` to import-design.md, rewritten 2026-11-20 around COD-06 (DEC-096) and Waves 5 and 15.                       |
| 2026-11-21    | Renumbered from DEC-051 to COD-02 (commit 3038bbe).                                                                                                                                                                   |
| 2026-12-14    | Kept: "built in 0.5.0", "Stage B", the format comparison and the history removed; review-level text moved to COD-03; Wave 15 items added as "Not built".                                                              |
| 2026-12-15    | Changed: no Structurizr input in 1.0.0; BMO may propose component-to-file links, checked against the path; the readiness report keeps counts and drops minutes, and never says "100%"; one draft per container at C3. |
| 2026-12-18    | Changed (owner's answer to OQ-COD-1, found by the Wave 30 evaluation): BMO's suggested labels replace a relationship's current description when a person accepts the item; every other import keeps the `not-empty` rule. Not built (Wave 2, part 2b). |
| 2026-12-22 | Changed (Wave 5b): the scan reads imports with the one pattern table, so every language with import patterns gives lines between components; `evidence.json` is version 2 (the version of the patterns, the imports that match several files), and a version 1 file says to scan again; project files of Maven, Gradle, Cargo, Bundler, Composer and .NET are read; the scan says when source folders lie deeper than `componentDepth` allows. |
| 2026-12-22 | Changed (owner's answer to OQ-COD-3): a folder that only leads to one other folder (tests and data aside) and holds no source file does not count toward `componentDepth`; the version in `evidence.json` goes up, so an older scan says to scan again. |
| 2026-12-22 | Changed (Wave 33b): a C2 or C3 level and the label suggestions can be asked in parts; dp merges the answers by fixed rules into one draft (the first value wins, each difference is a warning), also from some of the parts. |
| 2026-12-23 | Changed (Wave 15a): the guided interview is an entry of its own (COD-17). Built: the folders that are no components, the question when folders look like layers, the "no LLM" and "needs an LLM" badges, the readiness report without minutes and percent, and BMO's size with the cost of its input only with an LLM. A field a person answered in the interview is written over main, once; `keyCode` in an import file; a candidate rejected in the interview counts as decided; the version in `evidence.json` goes up. |
| 2026-12-23 | Built (Wave 15b): BMO proposes at C3 which files belong to a component and which to open first, each checked against the code; its prompts print the whole import schema. Changed: suggested labels that come back through the person's own agent or chat app replace the current description too, as those of a direct run do; an answer can go beside the questions of the guided import instead of into a draft; a service and a job that run the same code are told apart by what BMO cites, and an image that a service builds counts as the same code; the guided import has the badge "works without an LLM". |
| 2026-12-26 | Changed (Wave 19; the owner's answer): the code import is closed to a role with a "Cannot see" list. |

## COD-03 - What an import file cannot vouch for itself, and what the import and BMO code will not read or keep

| Date       | Change                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-064: What an import file cannot vouch for itself, and what the import and BMO code will not read or keep.                                                         |
| 2026-11-21 | Renumbered from DEC-064 to COD-03 (commit 3038bbe).                                                                                                                              |
| 2026-12-14 | Kept and shortened; roles as permissions (`import`, `import.final`); run-confirmation details and hub BMO settings moved to COD-08.                                              |
| 2026-12-15 | Changed: a person may send a masked item as it is, per item or per run (the choice is in the hash), plus a per-project "not a secret" list; the code folder counts as inside dp. |
| 2026-12-19 | Built (Wave 16b): the one-file pick. BMO reads one text file (.txt, .md, .csv, .json, at most 256 KB) that a local attachment names, for one run, only where dp runs on this computer and, with sign-in on, for a holder of `bmo.settings`; the text is masked and covered by the preview hash and read again for the run. |
| 2026-12-21 | Changed (Wave 5a): text that dp prints to a terminal and that a model, the code or a hand-edited file can write is shown with control characters and direction marks as spaces (`terminalSafe`, `terminalLine`; `--json` exact); BMO's file gate refuses every file when the intake or the ignore file is there but cannot be read; the own folders are never read (SEC-02). |
| 2026-12-22 | Changed (Wave 5b): "no import found" counts against a proposed relationship only when dp could have found one; a hidden path is opened only where the allow-list covers it (SEC-02); password values in CI files are masked in more forms. |
| 2026-12-22 | Changed (owner's answer to OQ-COD-2): a data item, or any other object in a text that is JSON as a whole, named like a secret is a name and no secret, unless the text holds a value it could be about; the value of an object that names a secret is masked wherever it stands in the object (before, it got through when another member stood between them). |
| 2026-12-22 | Changed (Wave 33b): the answer to a part of an import is stored whole, or not at all when it holds what looks like a secret or a value sent as it is. |
| 2026-12-23 | Changed (Wave 15a): the entry names which intake texts count as typed, and a text that dp or the repository wrote and a person only took is none of them; a path closed in the intake takes effect without a new scan; files of `architecture/import/` that lead out of the project through a link are neither read nor written; an intake that cannot be read is never written over. Built: the review says "You accepted this; dp could not check it". |
| 2026-12-23 | Changed (Wave 15b): the entry says what of the guided import reaches BMO (answers, each with what dp asked and what the answer means in dp's own words, without names; notes; the general context; files of the code folder that people named; all masked, the answers at most 30,000 characters) and what does not; masking also reads a key behind another key on the same line and in the marks of Markdown; a text taken from BMO is no typed text; a file on this computer that is named there can be picked for one direct run of a level or a part (`localFile`); the link guard covers the files of an import draft, the handoff folders with the two files beside them, and `.gitignore`. |
| 2026-12-23 | Changed: a file with Windows line ends is masked like any other (most rules for whole lines did not run on one); a value on the lines under a key with nothing behind it is masked in more forms (under a nested key, in quotes over several lines, after a `\`, in a list); the next variable and the "#" or "-" under an empty `API_KEY=` are no value of it. |
| 2026-12-24 | Changed (Wave 31): nothing of a design review is evidence for an import or goes into an import prompt. |
| 2026-12-27 | Changed (Wave 22): when a summary of a digest is kept, and that nobody can cite one (COD-13). Fixed: facts of the stored scan about a path that was closed after the scan could still go into a prompt; each is now held against what is closed at that moment. |
| 2026-12-27 | Changed (Wave 20): what is said in "Talk it through" (COD-13) and evidence. Only the words a person typed go into a description, never an option of BMO's that they picked; nothing that BMO says there is evidence; a typed answer that looks like a secret is refused and not stored. |
| 2026-12-28 | Changed (Wave 29): the one-file pick refuses a file in one of the project's own folders (`architecture/`, the hand-off folder, `.dp/`), because the log file of System Testing and a written hand-off lie there. |

## COD-04 - Backtracking from a step: data, code, functions and history

| Date          | Change                                                                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15    | Decided as DEC-047: Backtracking from a step: data, code, functions and history.                                                                                                            |
| by 2026-11-20 | The function finding by pattern is to be replaced by the generic reader of COD-06 (DEC-096) (planned).                                                                                      |
| 2026-11-21    | Renumbered from DEC-047 to COD-04 (commit 3038bbe).                                                                                                                                         |
| 2026-12-14    | Kept: changes recorded as decided, not built (whole file with editable highlighting; 3 commits per file; window of 7, 14, 30 or n days, default 7).                                         |
| 2026-12-15    | Changed: highlights are key-code pins, lines changed in the window and functions other steps import; the last 3 commits per code file and 15 for the model; windows of 7, 14, 30 or n days. |
| 2026-12-21 | Changed (Wave 5a): the pins that the highlights show are key code, now COD-15 (they were cited as COD-06); the whole file with highlights stays not built, now named Wave 5b. |
| 2026-12-22 | Changed (Wave 5b): the whole file with highlights is built: pinned, changed and used by another step, named in words beside the lines, with pin and unpin; changed lines are worked out against the text shown, in a draft and at a git version too. |

## COD-05 - The code level shows where a connection enters and leaves the code

| Date       | Change                                                                                  |
| ---------- | --------------------------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-069: The code level shows where a connection enters and leaves the code. |
| 2026-11-21 | Renumbered from DEC-069 to COD-05 (commit 3038bbe).                                     |
| 2026-12-14 | Kept and shortened.                                                                     |
| 2026-12-15 | Changed: a code diagram can show only files that sit on a line to another element.      |
| 2026-12-21 | Changed (Wave 5a): the code diagram skips the project's own `architecture/` folder and BMO's hand-off folder (SEC-02); the toggle stays not built, now named Wave 5b. |
| 2026-12-22 | Changed (Wave 5b): the toggle "Only files on a line to another element" is built, kept per project, person and diagram in the browser; the panel lists the imports that match several files, for which no line is drawn. |

## COD-06 - dp finds code by search, and reads imports and definitions with one pattern table

| Date       | Change                                                                                                                                                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-096: dp finds code by search, pins key code, and reads imports and definitions with one generic regex reader [planned, not built]. Status then: accepted, not built (Waves 5 and 7).                                                                                |
| 2026-11-21 | Renumbered from DEC-096 to COD-06 (commit 3038bbe).                                                                                                                                                                                                                                |
| 2026-12-14 | Kept: PRO-19 N2, N4, N5, N8 and PRO-20 P8 folded in; the metrics sentence moved to the new COD-12.                                                                                                                                                                                 |
| 2026-12-15 | Changed: the regex reader is kept as one pattern table with line-start anchoring and a generic comment and string masking pass; BMO only for unresolved cases, checked against the file; data-only language packs for Python, JS/TS and Java; a small `pom.xml` and Gradle reader. |
| 2026-12-21 | Changed (Wave 5a): search is built (`where`, `dp find --code`, `GET /api/code/search`): it reads only what BMO may read, shows masked lines and works out every number from the masked text; the code viewer stays unmasked (owner's answer). Title and decision no longer hold key code, which is COD-15. "Hits that look like a definition first" is not built (Wave 5b). The pattern table, the packs and the manifests stay not built, now named Wave 5b. |
| 2026-12-22 | Changed (Wave 5b): the pattern table is built, with data-only packs for 13 languages (imports and definitions) and Swift (definitions only); it replaced the readers for Python and JavaScript/TypeScript, and each difference has a reason in `tests/fixtures/code-reader/accepted.json`; search puts a file that defines the name first. |
| 2026-12-26 | Changed (Wave 14b): the entry points to COD-19 for a search by the words of a question; the search for a name is as it was. |

## COD-07 - Architecture drift is parked; Wave 6 builds findings and acknowledgements only [planned, not built]

| Date       | Change                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20 | Decided as DEC-097: Architecture drift is parked; Wave 6 builds findings and acknowledgements only [planned, not built]. Status then: accepted, not built (Wave 6). |
| 2026-11-21 | Renumbered from DEC-097 to COD-07 (commit 3038bbe).                                                                                                                 |
| 2026-12-14 | Out of scope: the drift part moved to local/decisions.md; the findings part stays in the plan of Wave 6 (built since: MOD-19).                                                |
| 2026-12-15 | Out of scope: drift detection moves to local/decisions.md and the planned feature A11.                                                                              |

## COD-08 - BMO: where it runs, who may run it, and how an import draft is applied

| Date          | Change                                                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16    | Decided as DEC-065: BMO: where it runs, who may run it, and how an import draft is applied.                                                                                                                         |
| by 2026-11-20 | The size refusal (`runTokenLimit`) is to be replaced by a refusal only above the chosen model's context window, with a warning and the estimate below that (PRO-16 (DEC-099), Q-C1b); not built.                    |
| 2026-11-21    | Renumbered from DEC-065 to COD-08 (commit 3038bbe).                                                                                                                                                                 |
| 2026-12-14    | Kept and rewritten: BMO is on by default (was off); size rule rewritten from PRO-16, PRO-19 and PRO-23; roles as permissions (`bmo.run`, `draft.create`, `edit`, `admin`); partial apply and `via` moved to COD-02. |
| 2026-12-15    | Changed: the digest budget follows the context window; a `command` backend (dp runs the person's own agent tool) comes after the file route is proven; `bmo.run` is a per-role permission.                          |
| 2026-12-17 | Built in Wave 26a: `bmo.run` replaces `allowedRoles`; an old list is moved into the roles once at a writable start (unfinished until every project is moved); `bmo set --roles` removed; settings change with the hub permission `bmo.settings`. |
| 2026-12-19 | Changed (security review of Wave 25b): a command in `.dp/bmo.json` runs only once it was accepted on this machine for that folder (`dp bmo set --accept-command`, the settings page's accept, or a command typed and saved here); one a cloned or copied folder brings is no route. |
| 2026-12-22 | Changed (Wave 14a): the context window is built, and a known window replaces the pass-budget refusal (which stays while no window is known); the direct backend includes a server that speaks the OpenAI chat API; the one call made before a confirmation (Ollama's model window, the model's name only) is named; the hash also covers the keep-alive and the window's limits. The window's details moved to the new entry COD-16. |
| 2026-12-22    | Changed (Wave 33a): turns are built for chat questions, so a question too large for one prompt is split instead of refused; a too-long reply from a provider carries the window to try. |
| 2026-12-22 | Changed (Wave 33b): imports of C2 and C3 and label suggestions are split into parts instead of refused; a part's handoff uses BMO's own routes and folder and needs `draft.create` and `import` too. |
| 2026-12-23 | Changed (Wave 15b): an answer for a level or for labels can go beside the questions of the guided import (`into: "cards"`; `bmo.run` and `import`, no `draft.create`), and `POST /api/bmo/conversations/:id/cards` puts the answers of an import in parts there. The Import page's hand-off writes a prompt for a chat app that opens no files (`chat: true`), and the prompt for a level has the block `person-context`. A reply sent with `for` is refused with 409 when the last written prompt was for another part, or when the answer itself belongs to another one. A direct run takes what the paste box takes, and says what is wrong with any other reply in its words. |
| 2026-12-23 | Changed: the choice "my own agent or chat app" of one browser ends when a ready route is saved there, and no longer hides an LLM that somebody connected later: one line says so and leads there and back. The label over an answer names the provider with the model. A person whose role may not run BMO is led to the Roles tab. |
| 2026-12-24 | Changed (Wave 11): the reviews of COD-18 are asked in one request each, are refused when too large, and need `bmo.run` only. |
| 2026-12-26 | Changed (Wave 19): a prompt is built for the person's role. For a role with a "Cannot see" list the command backend, an answer read from the hand-off folder, a file of this computer and the facts of the code scan are closed. The preview says who can read each block (SEC-08). |
| 2026-12-27 | Changed (Wave 22): a 15th task, `digest-summary` (COD-13). An answer is not shown to a person whose account or access to the project was taken away while BMO answered. |
| 2026-12-27 | Changed (Wave 20): a 16th task, `talk` (COD-13). "Send as it is" for every value at once is not taken for a round of a stored talk. |
| 2026-12-27 | Changed (0.13.0): an answer in BMO's hand-off folder that nobody has read is kept when the same prompt is written again, for every task, and another prompt takes its place only after the person was asked (`dp bmo run`: is refused). |
| 2026-12-28 | Changed (Wave 29): a template of its own for one observed call, `explain-call`, with the cite kind `call`. The task stays `explain`; no other template or hash changed. |
| 2026-12-29 | Changed (Wave 36): a coding agent connected over MCP (PRO-12) reads with no preview; one OK for each project on this computer stands in its place. |
| 2026-12-30 | Changed: Claude Code on the person's computer is one more direct way, the first on the card and in the settings (COD-20). The command backend sets the variable that keeps Claude Code from reading files a prompt names with "@". |

## COD-09 - BMO chat: questions about named objects, every message previewed

| Date          | Change                                                                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-17    | Decided as DEC-073: BMO chat: questions about named objects, every message previewed.                                                                                         |
| 2026-11-19    | Amended by REC-03 (DEC-092) and COD-11 (DEC-094) (planned).                                                                                                                   |
| by 2026-11-20 | The 24,000-token code cap is dropped (PRO-16 (DEC-099)); the preview shows the approximate size before sending.                                                               |
| 2026-11-21    | Renumbered from DEC-073 to COD-09 (commit 3038bbe).                                                                                                                           |
| 2026-12-14    | Kept: the dropped cap is shown as "Not built" (it is still in the code); provenance removed.                                                                                  |
| 2026-12-15    | Changed: diagram and lens are optional and the preview names them; the 10-object limit becomes a size-only rule once the window exists; the 24,000-token code cap is removed. |
| 2026-12-18 | Built (Wave 1): the preview names the diagram, the lens and the template; the answer is cited statements. The chat by handoff stays in Wave 25. |
| 2026-12-22 | Changed (Wave 14a): what dp fills a message up to follows the model's context window; the chat app limit is shown as the smaller of the typed number and what the window leaves; the 24,000-token code cap and the 10-object limit stay until Wave 33 (the entry had said there was no cap on code). |
| 2026-12-22    | Changed (Wave 33a): the 24,000-token code cap is removed (with no window known only the run budget and the intake's budget limit code, "limit not set") and up to 50 objects may be named (was 10); a large question is split into turns, each previewed; conversations are stored, private to the person, the newest 50 per person and project, with secrets masked (before: the answer was not stored and a reload lost the chat). Owner's answers: stored and private as stated; one turn stays the default with an offer to split, and the plan comes first only when one turn would be refused or would lose an object the person named; with no known window both old fixed limits go. |
| 2026-12-22 | Changed (Wave 33b): an import in parts is stored as a conversation of its own, counted in the 50; the chat lists questions only. |
| 2026-12-23 | Changed (Wave 15b): the entry names the second place where an answer about an import is stored, `architecture/import/bmo-suggestions.json`, sealed with the same key under a purpose of its own. A conversation whose answers go there stays private; the suggestions do not. An answer that says nothing new leaves the last one in its place. |
| 2026-12-24 | Changed (Wave 11): the reviews of COD-18 are neither split into turns nor stored as a conversation. |
| 2026-12-26 | Changed (Wave 19): a stored turn keeps a hash of what the person's role saw; for a role with a "Cannot see" list, a turn made when they saw something else is neither shown nor sent on. |
| 2026-12-26 | Changed (Wave 14b): a question that names no object also gets code, found by its words; where the code of the named objects does not all go in, the pieces that fit the question are added (COD-19). |
| 2026-12-27 | Changed (Wave 22): a question also gets the digests of the code around it, where dp has built some (COD-13). A written prompt keeps which digests it holds (`digests.json`), so its reply is still read when code around the question changed meanwhile. |
| 2026-12-27 | Changed (0.13.0): a written request for a summary of a digest keeps its whole prompt there, so its reply is shown also when the digest was built again (COD-13). |
| 2026-12-27 | Changed (Wave 20): a person's "Talk it through" is stored as a conversation of its own, outside the 50 and outside the list. A written prompt names the conversation it belongs to, so deleting the conversation empties the hand-off folder of it. Writing the same prompt of a stored turn again keeps an answer that lies beside it. |
| 2026-12-27 | Changed (0.13.0): removing a person also deletes the prompt of theirs that waits in BMO's hand-off folder. Where deleting a conversation leaves its prompt there, as on a read-only server, dp says so. What happens to an answer that lies there is in COD-08. |

## COD-10 - BMO works without an LLM [planned, not built]

| Date       | Change                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| 2026-11-19 | Decided as DEC-093: BMO works without an LLM [planned, not built]. Status then: accepted, not built (Wave 2). |
| 2026-11-21 | Renumbered from DEC-093 to COD-10 (commit 3038bbe).                                                           |
| 2026-12-14 | Kept: no "off by default"; the determinism classes and the import step badges folded in.                      |
| 2026-12-15 | Changed: each BMO task names its computed parts first.                                                        |
| 2026-12-18 | Built (Wave 1): the result classes, `docs/determinism.md`, citation checks on text answers, one fixed template per situation, sampling in the run log. Evaluation and the commands are still not built. |
| 2026-12-18 | Built (Wave 30): the evaluation: cases in `demo/bmo-eval/` over a temporary copy of the demo, `dp bmo eval` (`--canned`, `--preview` with one combined hash, `--yes-send HASH`), scored on ids and citations; expected unknowns by whole-term match (approximate). The commands are still not built. |
| 2026-12-21 | Changed (Wave 5a): `where` joins the commands that need no LLM (`/where NAME` with an LLM on); `propose-key-code@1` is a BMO task whose rows dp verifies one by one before a person can pin them (COD-15). The template versions are corrected to the code: the text templates are `@6` and `help@4` since Wave 16b (the entry still said `@5` and `help@3`). |
| 2026-12-22 | Changed (Wave 5b): BMO's task `resolve-imports@1` is built: which file an import means when it matches several; dp checks each row and only shows it. |
| 2026-12-22 | Changed (Wave 14a): a server that speaks the OpenAI chat API gets temperature 0 and a seed; an evaluation case over the context window is not sent and counts as `too-large`. |
| 2026-12-22 | Changed (Wave 33a): the templates `ask-part@1` and `ask-combine@1` are new; the combining turn cites the parts' statements with the cite kind `answer`. |
| 2026-12-22 | Changed (Wave 33b): the template `import-level-part@1` is new; merging the parts calls no LLM; an evaluation case can be the last part of a level. |
| 2026-12-23 | Changed (Wave 15a): the questions of the guided import and the draft from their answers call no LLM; BMO's import tasks leave out the candidates a person rejected there. The prompts are unchanged. |
| 2026-12-23 | Changed (Wave 15b): the import templates are `import-level@4`, `describe-to-model@4`, `suggest-labels@4` and `import-level-part@2`, and `PROMPT_VERSION` is 2.3.0: the schema they print has `keyCode`, the guide for C3 asks for it, and what BMO is not sure of is marked. The entry says how the page names what BMO says, which badges it has and what it shows with no LLM. |
| 2026-12-24 | Changed (Wave 11): the templates `antipattern-review@1`, `check-decisions@1` and `propose-ratings@1` are new; the other templates and `PROMPT_VERSION` are as they were. The evaluation has seven cases for them and does not score verdicts or stars. |
| 2026-12-26 | Changed (Wave 14b): an evaluation case is built with the search for code, or without it (`"search": false`), can take the files of another case (`filesOf`), and can expect a line of a file. A cite may span excerpts of one file that follow each other without a gap. |
| 2026-12-27 | Changed (Wave 22): the templates `digest-summary@1`, `explain-object-digests@1`, `ask-digests@1` and `ask-part-digests@1` are new; a prompt without digests keeps its template, its bytes and its hash. A line of a digest can be cited as a fact only where this computer read it in the code (COD-13). An evaluation case has digests only with `"digests": true`. |
| 2026-12-27 | Added (Wave 20), decided by the owner on this day: the user guide names three Claude models and which did best for which BMO task. Before, the review files said only "a hosted model". |
| 2026-12-27 | Changed (Wave 20): the templates `talk-system@1`, `talk-container@1` and `talk-component@1` are new; the others and `PROMPT_VERSION` are as they were. The reason of a question is checked like a statement, and a question whose reason has cites and none that holds is held back. The evaluation has four cases of the talk, which can bring what was said in earlier rounds. |
| 2026-12-27 | Changed (the owner's choice after the comparison of Wave 20): the default model for the Claude API is Claude Sonnet 5.6 (was Claude Opus 5.5). Added: BMO has to give more right answers before 1.0.0; how is open (OQ-COD-5). |
| 2026-12-30 | Changed: the evaluation, and most of dP's own tests, run on a frozen copy of the demo bank (`demo/bmo-eval/bank/`), so that the demo can grow and the scores stay comparable. |

## COD-11 - BMO can reach everything the UI shows [planned, not built]

| Date       | Change                                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-19 | Decided as DEC-094: BMO can reach everything the UI shows [planned, not built]. Status then: accepted, not built (Waves 1, 2, 16).                                |
| 2026-11-21 | Renumbered from DEC-094 to COD-11 (commit 3038bbe).                                                                                                               |
| 2026-12-14 | Kept: decisions, comments, roles and permissions are searchable; a rule for files outside dp added; the attachment exception kept.                                |
| 2026-12-15 | Changed: each data block names its author and role, and the entry says the text is not vetted; attachments: text files are read (masked), other files are listed. |
| 2026-12-18 | Built in part (Wave 1): the context pack builder, the manifest, the screen-parity test and docs under the code root. An author and role per block moves to Wave 2, because model fields have no author of their own. |
| 2026-12-19 | Changed (Wave 16b): a file on the person's computer is still only listed by name in the pack; it is read when the person picks that one text file for one run (COD-03). |
| 2026-12-24 | Changed (Wave 9): rating rows reach a prompt without who set them and when; the needed stars a container takes from its system, and a decision's expected impact, are a line each. |
| 2026-12-24 | Changed (Wave 11): the packs of BMO's reviews carry the open findings, the coupling figures and what is asked, in blocks of their own; reference notes can reach BMO this way. The other packs still name the coupling figures as left out. |
| 2026-12-26 | Built (Wave 19): a pack is made from the version as the person's role sees it; the visibility rule of the pack builder is a second look at the text. |
| 2026-12-26 | Changed (Wave 14b): the pack of `antipattern-review` can hold pieces of code found by the words of the problems, never of a document (COD-19). |
| 2026-12-27 | Changed (Wave 20): the packs of a talk carry the open findings and the coupling figures too. What a person said in a talk goes only into the later rounds of that talk. |

## RUN-01 - Sample data on relationships and connector stages

| Date       | Change                                                                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-043: Sample data on relationships and connector stages.                                                                                                                  |
| 2026-11-16 | Amended by RUN-06 (DEC-075).                                                                                                                                                            |
| 2026-11-21 | Renumbered from DEC-043 to RUN-01 (commit 3038bbe).                                                                                                                                     |
| 2026-12-14 | Kept: flow-step samples added; "save an observed body" and backtracking (Wave 13) folded in; the cap is to be lowered, number to be confirmed.                                          |
| 2026-12-15 | Changed: the sample cap is 1,000 characters for relationship, stage and flow-step samples; System Testing says "too long" instead of cutting; `dp check` warns on older longer samples. |
| 2026-12-20 | Built (Wave 27): the 1,000-character cap for relationship, stage and flow-step samples (`SAMPLE_MAX`, `src/shared/samples.ts`). Only a new or changed sample is refused, so an older long sample never blocks an edit and cannot be copied; the field keeps a refused text; "Save as example" refuses instead of cutting (it cut at 8,000 characters before); `dp check` warns and changes nothing. |
| 2026-12-27 | Built (Wave 13): the example data of a relationship can be its contract, and live calls are compared with it (MOD-21). |

## RUN-02 - Observed data stays masked, including personal financial data

| Date       | Change                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-045: Observed data stays masked, including personal financial data.                                                        |
| 2026-11-16 | Amended by RUN-06 (DEC-075): masking is done on the server, at every depth.                                                               |
| 2026-11-21 | Renumbered from DEC-045 to RUN-02 (commit 3038bbe).                                                                                       |
| 2026-12-14 | Kept: wrong path fixed (`src/shared/secretFields.ts`); server-side masking at every depth and the "•••" edit rule moved here from RUN-06. |
| 2026-12-15 | Changed: the mention of traces is dropped.                                                                                                |
| 2026-12-15 | Changed: trace attributes are named again among the data that stays masked.                                                               |
| 2026-12-28 | Changed (Wave 29; the owner's answer): an exception to "never written to disk": a call sent to BMO through the hand-off folder or the command backend is written there, masked, until its answer is read. The optional log file holds the path of each call, as it is shown. More names count as secret in a call, in more places, and an edit is refused when a hidden value would go to another host or into sight. |

## RUN-03 - Trace files are read from a folder and laid over the model

| Date          | Change                                                                                                                                                                                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15    | Decided as DEC-046: Trace files are read from a folder and laid over the model.                                                                                                                                                                                                                               |
| 2026-11-16    | Amended by RUN-05 (DEC-074): dp no longer adds a `traceparent` header.                                                                                                                                                                                                                                        |
| by 2026-11-20 | The trace viewer is part of System Testing's screens and goes behind the same switch as the mode (PRO-20 (DEC-104), planned_features.md A8); the code and tests stay.                                                                                                                                         |
| 2026-12-16 | Added: the span attribute `dp.element` is part of the public surface and kept stable (OQ-STK-1, Wave 28a). |
| 2026-11-21    | Renumbered from DEC-046 to RUN-03 (commit 3038bbe).                                                                                                                                                                                                                                                           |
| 2026-12-14    | Kept: the switch is not yet in the text (pending); the `traceparent` history line dropped.                                                                                                                                                                                                                    |
| 2026-12-15    | Out of scope: moved to local/decisions.md; the code is kept until a later keep-or-delete choice and the trace picker leaves the Test screens.                                                                                                                                                                 |
| 2026-12-15    | Back in decisions.md (from local/decisions.md): basic trace support stays in 1.0.0 (trace files from one folder, spans matched to elements, hops matched to relationships, differences shown, the trace view and the trace picker in System Testing's screens); detailed trace analysis is a planned feature. |
| 2026-12-26 | Changed (Wave 19; the owner's answer): traces are closed to a role with a "Cannot see" list. |

## RUN-04 - Live UI inspector: the running app framed through a local proxy, calls matched to endpoints on relationships [superseded by 074]

| Date       | Change                                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-044: Live UI inspector: the running app framed through a local proxy, calls matched to endpoints on relationships [superseded by 074]. |
| 2026-11-16 | Superseded by RUN-05 (DEC-074): the live UI inspector was removed.                                                                                    |
| 2026-11-21 | Renumbered from DEC-044 to RUN-04 (commit 3038bbe).                                                                                                   |
| 2026-12-14 | Out of scope: moved to local/decisions.md; the code is already gone.                                                                                  |
| 2026-12-15 | Deleted; kept only as a one-line idea. The `dp.ui.url` fallback stays.                                                                                |

## RUN-05 - The live UI inspector and the demo web app are removed

| Date       | Change                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-074: The live UI inspector and the demo web app are removed.                                                |
| 2026-11-21 | Renumbered from DEC-074 to RUN-05 (commit 3038bbe).                                                                        |
| 2026-12-14 | Deleted; history only. Its kept parts are current entries (`dp.endpoints` in RUN-06, traces in RUN-03, samples in RUN-01). |

## RUN-06 - System Testing mode: pause and change live calls on the diagram

| Date          | Change                                                                                                                                                                                                                                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16    | Decided as DEC-075: System Testing mode: pause and change live calls on the diagram.                                                                                                                                                                                                                                                                                               |
| by 2026-11-20 | System Testing is hidden by default for 1.0.0: off unless `dp serve --testing` (or a setting) turns it on; its tests stay in CI and the docs call it experimental (PRO-20 (DEC-104), planned_features.md A8); not built.                                                                                                                                                           |
| 2026-11-21    | Renumbered from DEC-075 to RUN-06 (commit 3038bbe).                                                                                                                                                                                                                                                                                                                                |
| 2026-12-14    | Kept and cut to about 200 words: masking to RUN-02, forwarding rules to RUN-07; "later: saved test cases and `dp test`" to the private local notes; the hidden-by-default switch is pending.                                                                                                                                                                                       |
| 2026-12-15    | Changed: basic testing of calls between services is on by default and is never called debugging; a flow is the plan and System Testing the run; "Send this call to BMO"; about 1,000 calls in memory and an optional metadata-only log file; paused-call limit is a setting (default 50); one shared session per project that shows who paused or changed a call; main model only. |
| 2026-12-15    | Changed: the trace view is part of System Testing's screens, with the trace picker in the testing strip.                                                                                                                                                                                                                                                                           |
| 2026-12-23 | Changed: a target has 30 seconds to answer, and more while dp holds another call and for 30 seconds after that, because it may be waiting for that call (two open points in a row). |
| 2026-12-26 | Changed (Wave 19; the owner's answer): System Testing is closed to a role with a "Cannot see" list. |
| 2026-12-28 | Built (Wave 29): the limits, the reasons in the run log, who acted on a call, the log file and "Send this call to BMO". Changed, settled with the owner: BMO can be asked on every route, the hand-off folder and the command backend included; paused calls are also limited to 32 MB of bodies; the Test button stays for people without `testing`, for the trace view; a call is cut into at most 20 pieces, of which nothing is stored. |

## RUN-07 - Where something runs: `dp.run.url`

| Date       | Change                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16 | Decided as DEC-076: Where something runs: `dp.run.url`.                                                                         |
| 2026-11-21 | Renumbered from DEC-076 to RUN-07 (commit 3038bbe).                                                                             |
| 2026-12-14 | Kept: the forwarding rules (main model only, this machine unless `--allow-target-host`, metadata refused) moved in from RUN-06. |

## RUN-08 - The demo gets a made-up git history and a running web app [half superseded by 074, 077]

| Date       | Change                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-15 | Decided as DEC-048: The demo gets a made-up git history and a running web app [half superseded by 074, 077]. Status then: accepted; the web-app half was superseded by RUN-05 and the demo system is RUN-09. |
| 2026-11-21 | Renumbered from DEC-048 to RUN-08 (commit 3038bbe).                                                                                                                                                          |
| 2026-12-14 | Moved to demo/README.md, where it was already stated (four made-up commits, skipped inside a repository).                                                                                                    |

## RUN-09 - The demo gets a small runnable system

| Date          | Change                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-16    | Decided as DEC-077: The demo gets a small runnable system.                                                                      |
| by 2026-11-20 | `dp serve --demo` will start the five services only with `--with-system` (PRO-20 (DEC-104), planned_features.md A8); not built. |
| 2026-11-21    | Renumbered from DEC-077 to RUN-09 (commit 3038bbe).                                                                             |
| 2026-12-14    | Moved to demo/README.md and CONTRIBUTING's security model, where it was already stated; the `--with-system` switch is pending.  |
| 2026-12-15    | Changed: `dp serve --demo` keeps starting the five demo services.                                                               |

## WRK-01 - First use of the credentials: linked work status from GitHub

| Date       | Change                                                                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-15 | Decided as DEC-059: First use of the credentials: linked work status from GitHub. Status then: accepted (first use of SEC-06; GitHub only until WRK-02 added GitLab, SonarQube and Jira). |
| 2026-11-21 | Renumbered from DEC-059 to WRK-01 (commit 3038bbe).                                                                                                                                       |
| 2026-12-14 | Out of scope: moved to local/decisions.md, merged with WRK-02's live-status and connections part into one local entry.                                                                    |
| 2026-12-15 | Out of scope: linked work is removed from 1.0.0 and moved to local/decisions.md; the code is removed before the waves.                                                                    |

## WRK-02 - Linked work from GitHub, GitLab, SonarQube and Jira, pushed from CI, pinned anywhere

| Date       | Change                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-085: Linked work from GitHub, GitLab, SonarQube and Jira, pushed from CI, pinned anywhere.                               |
| 2026-11-21 | Renumbered from DEC-085 to WRK-02 (commit 3038bbe).                                                                                     |
| 2026-12-14 | Kept: offline core only (pinning, import, CLI); live status, tool connections and the rejected live API sync moved to the local WRK-01. |
| 2026-12-15 | Out of scope: linked work is removed from 1.0.0 and moved to local/decisions.md.                                                        |

## WRK-03 - A Work page for every pinned item

| Date       | Change                                                                           |
| ---------- | -------------------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-086: A Work page for every pinned item.                           |
| 2026-11-21 | Renumbered from DEC-086 to WRK-03 (commit 3038bbe).                              |
| 2026-12-14 | Kept: the Refresh status button and the tool-status column removed.              |
| 2026-12-15 | Out of scope: linked work is removed from 1.0.0 and moved to local/decisions.md. |

## WRK-04 - The severity mapping is a model setting, explained and edited on the Work page

| Date       | Change                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-087: The severity mapping is a model setting, explained and edited on the Work page. |
| 2026-11-21 | Renumbered from DEC-087 to WRK-04 (commit 3038bbe).                                                 |
| 2026-12-14 | Kept: the refresh use and the Jira table removed.                                                   |
| 2026-12-15 | Out of scope: linked work is removed from 1.0.0 and moved to local/decisions.md.                    |

## WRK-05 - Work across projects on the hub pages

| Date       | Change                                                                           |
| ---------- | -------------------------------------------------------------------------------- |
| 2026-11-17 | Decided as DEC-088: Work across projects on the hub pages.                       |
| 2026-11-21 | Renumbered from DEC-088 to WRK-05 (commit 3038bbe).                              |
| 2026-12-14 | Kept: tool connections dropped from the response description.                    |
| 2026-12-15 | Out of scope: linked work is removed from 1.0.0 and moved to local/decisions.md. |

## COD-12 - Coupling metrics are computed from the model's lines

| Date       | Change                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-14 | Added as a new entry: coupling metrics computed from the model's lines (Wave 7; `dp metrics` CSV kept, from PRO-20 P9); the metrics sentence of COD-06 moved here. |
| 2026-12-15 | Changed: metrics get a Metrics page with formulas and examples, and a brownfield view from scan facts; LCOM only with a parser dependency.                         |
| 2026-12-24 | Built (Wave 7). Settled by the owner: no cycle runs through a person; the scan's tab shows containers with their folders (recent change counts and files with no import line move to the planned features, and unmapped code stays on the Findings page); the static export holds the figures only with `--with metrics`. |
| 2026-12-24 | Changed (Wave 8b): the preset Structure (MOD-20) has the limits on Ca, on Ce and on both. |
| 2026-12-24 | Changed (Wave 11): the packs of BMO's reviews (COD-18) carry the coupling figures of the part they are about. |
| 2026-12-26 | Changed (Wave 19): for a role with a "Cannot see" list the figures count visible lines only and say so, and the figures of the code scan are closed. |

## COD-13 - Large codebases are read in parts: rounds planned by dp, and stored digests

| Date       | Change                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-14 | Added as a new entry: rounds (Wave 20), digests (Wave 22, from PRO-19 N13) and long prompts in numbered parts for chat apps. |
| 2026-12-15 | Changed: each part of a long prompt is previewed; the turn mechanism is built in Wave 33.                                    |
| 2026-12-22 | Changed (Wave 33a): turns and numbered parts are built for chat questions; import levels and label suggestions in parts are part b of Wave 33.                              |
| 2026-12-22 | Changed (Wave 33b): import levels C2 and C3 and label suggestions in parts are built, merged into one draft. |
| 2026-12-23 | Changed (Wave 15a): a candidate rejected in the guided import is no unit of a part any more. |
| 2026-12-23 | Changed (Wave 15b): the answers of an import in parts can also go beside the questions of the guided import, instead of into one draft. |
| 2026-12-27 | Built (Wave 22): the digests of the code and the map, the summaries that BMO writes of them, and digests in BMO's prompts. Changed, settled by the owner: digests go into a prompt beside the code and not instead of it (the code around a part was never sent, so nothing is saved); there is one record per part and no index file; candidates of a scan get none, and the demo ships none; import prompts get none; a role with a "Cannot see" list gets none; an accepted summary has one mark, "accepted", and does not become a description by way of a draft. Proposed summaries are kept in `.dp/`, sealed, not in a git-ignored file of `architecture/`. |
| 2026-12-27 | Built (Wave 20): the rounds, as "Talk it through". Changed, decided by the owner on this day: a talk is private to the person who has it and is stored like the other conversations with BMO, outside the model and git (the entry had said that the state of the rounds lives in `architecture/import/`, in one file for the whole team). What the team should have, a person puts into the project with one of four actions. Settled in the wave: the number of questions is computed (3 to 8, more on request, at most 16 in a round); only typed words count as the person's; a round is one turn and is not split; "More questions" uses the same templates, with no template of its own; dp does not tick the item of the checklist by itself. Changed in words only: a prompt of an explanation or a question with digests has a template of its own, a round has not. |
| 2026-12-27 | Changed (0.13.0): a line between others of which a part does a step (`dp.stages`) is a line of that part, in the plan, the number of its connections and what BMO is told. A question that stands twice in one answer is no longer counted as asked before. The text of a part in BMO's reviews (COD-18) and in the import of its components names such a line too. |
| 2026-12-27 | Changed (0.13.0): files of types dp does not know are counted apart from data and named by their endings; a file that belongs to another part now is not said to be gone; dp says when the `.md` of a digest is missing or changed, when a code path leads to no file, and when an accepted summary is not shown; the reply to a request for a summary is checked against the prompt that was written, also after another build; BMO is told that an LLM wrote a summary. |
| 2026-12-28 | Changed (Wave 29): an observed call that is too large for one request is asked in numbered pieces that are no turns of a conversation: nothing is stored and nothing combines them (RUN-06). |

## MOD-16 - Adding an object needs only its structure; missing fields are warnings

| Date       | Change                                                                                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-15 | Added as a new entry (not built, Wave 8): adding an object needs only its structure; fields missing for its C4 level are warnings in `dp check` and checklist rules, never refusals, and "TBD" counts as present. |
| 2026-12-24 | Built (Wave 8a) as the preset "C4 basics", on by default (MOD-20). The owner's answers of this day: an empty field is a warning in `dp check` and on the Findings page, so `--strict` fails on it after the upgrade, but it is not in the number of findings to look at; a line between two components of the same container needs no technology (the entry said "between containers or components"); "Uses 2", "Uses 3" and so on count as no label, as "Uses" does, also on the checklist. |
| 2026-12-28 | Changed (Wave 37): a box with no line is a warning of "C4 basics" too (`c4/unconnected`, MOD-20). It is not an empty field, so it is in the number of findings to look at. |
| 2026-12-29 | Built (Wave 32b): the panel of an element or a line says below an empty description, technology or label what to write there. |

## CAN-12 - Every edit is saved at once

| Date       | Change                                                                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-15 | Added as a new entry (not built, Wave 27): every edit is saved to disk at once; Ctrl+S shows "Everything is saved; nothing to do" and stops the browser's Save dialog; commits are the Commit action of Wave 17. |
| 2026-12-20 | Built (Wave 27): Ctrl+S or Cmd+S works on every page and never opens the browser's Save dialog. It saves a field that saves when left, gives the unsaved-changes message of a form with a Save button, says "Nothing to save: this is a read-only snapshot." in the static export, and otherwise shows "Everything is saved; nothing to do". The code editor keeps its own Ctrl+S. |
| 2026-12-24 | Changed (Wave 8a): a limit on the Rules page that dp did not take has no Save button, so Ctrl+S says "Correct it, or press Escape in its field." there. |
| 2026-12-30 | Changed (Wave 38c): Ctrl+S saves the open part of a decision, wherever the keyboard is on that page; before, it pointed to the Save button of the form. The title said "Ctrl+S has nothing to do". |

## SEC-08 - A symbol shows who can see a thing

| Date       | Change                                                                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-15 | Added as a new entry (not built, Wave 19 with the hiding rules; the Permissions page of Wave 26 uses it too): one small symbol with three states, Anyone, Only some and Only you, shown beside things whose visibility a person might wonder about. |
| 2026-12-17 | The People and permissions page of Wave 26 shows the symbol from Wave 19 on; it is not built with the page. |
| 2026-12-26 | Built (Wave 19): the symbol stands on the panel of an element or a line that some role does not see, on comment threads, on the blocks of BMO's preview and at the lists of the Roles tab, with sign-in on only. Changed: "Only you" is shown in BMO's preview, not beside preferences, the bell log or unsaved text; an element that everyone sees has no symbol; the tooltip names roles, never people; a person whose own role has a list is not told that a thing is hidden from others. |
| 2026-12-26 | Changed (Wave 14b): a block of BMO's preview says "Anyone" when a person with any role may read the same text. Code that a search found (COD-19) is compared with the same pieces for each role, read through that role's own gate, and not with what a search of that role would find. |
| 2026-12-27 | Changed (Wave 20): "Only you" also stands at the head of "Talk it through", and on what was said in a talk in BMO's preview. |

## REC-07 - Images and files attached to the model live in a store beside it

| Date       | Change                                                                                                                                                                                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-19 | Decided and built (Wave 16a): attachments on elements, relationships, diagrams, decisions, notes, sticky notes and comments; a store named by SHA-256 in `architecture/attachments/`, the type worked out from the bytes, 10 MB per file and 500 MB per project, a raw upload route with its own cross-site rule, and the permission `attach`. |
| 2026-12-19 | Changed (Wave 16b): a reference to a file on this computer (a `{local}` attachment) can be added with a Reference button on elements, relationships, diagrams, comments and decisions, needing only the right to change the thing; it opens where dp runs on this computer (SEC-03), and BMO can read one picked text file (COD-03). Notes and sticky notes take no local references. |
| 2026-12-28 | Changed (Wave 21b): the stored files can go into a static export, with `--with attachments` (PRO-18), where a PDF is a download. Fixed: attached files open in a read-only panel too; before, their buttons were disabled together with the fields. |

## MOD-17 - Data access letters, people as roles, conditions on lines, variant flows

| Date       | Change |
| ---------- | ------ |
| 2026-12-20 | Decided and built (Wave 4; the owner's answers Q4.1 to Q4.6): C, R, U and D letters on data access, an old `write` read as C, U and D and an old `read` as R; the C4 people as the roles, with the Data access page showing own and "can reach" letters; three `dp check` warnings; the long-form matrix CSV with its formula rule; one optional condition per line (flag, value, text) with a chip and a Show lines filter; variant flows grouped by a name, with tabs and Compare with. |
| 2026-12-20 | Changed (Wave 4, security review): the CSV formula rule also puts an apostrophe before a formula character after leading spaces, and after a semicolon, a tab or a line break inside a cell, where a spreadsheet that splits on semicolons or tabs starts a cell. |
| 2026-12-20 | Changed (Wave 4, security review): the `dp check` warning about sensitive data people can delete names the first five people, then "and N more", and its walks from the people stop at 10,000,000 steps, past which the check is skipped with one warning (the home page counts it and `--strict` fails); a line holds at most 200 data access entries and an entry names data of at most 200 characters, refused at an edit that adds past them and reported when stored. |
| 2026-12-24 | Changed (Wave 8a): the warning that the check for deletes was skipped has no switch of its own; it is on and off with the rule "People who can delete sensitive data" (MOD-20). |
| 2026-12-24 | Changed (Wave 8b): the rules of the presets Data, Event-driven and Security basics (MOD-20) read the same letters. |

## MOD-18 - An element with no owner of its own shows its nearest ancestor's owner

| Date       | Change |
| ---------- | ------ |
| 2026-12-20 | Added as a new entry and built (Wave 27): an element with no owner of its own shows the owner of its nearest ancestor that has one; computed (`shownOwner`, `src/shared/owner.ts`) and never stored; the stored owner is what the diff, backtracking, BMO packs, the export report, multi-select and `--without owners` read; the CSV holds the shown owner. |

## MOD-19 - What a check finds has one shape, and "seen, and here is why it is fine" is kept in the model

| Date       | Change |
| ---------- | ------ |
| 2026-12-23 | Added as a new entry and built (Wave 6), from the owner's answers A5, Q6.1 and Q6.2 (word for word in the [wave review](waves/wave-06-review.md)): one Finding shape; acknowledgements as model data (`dp.acks`), each a merge unit of its own; the 19 kinds of warning of `dp check` and two kinds computed from the model as the first findings; the Findings page and overlay. The findings part of the removed COD-07 ends here; drift stays the planned feature A11. OQ-MOD-1 (what a broken connection is) is open, and its recommendation holds until it is answered. |
| 2026-12-24 | Answer to OQ-MOD-1, the recommendation, to which the owner left the choice: a broken connection names something that is not in the model, and a missing address is no finding. Nothing changes in what is built. The other option, a finding for each line with HTTP endpoints to an element without an address, would repeat what System Testing says where the address is needed, and ask every team that does not use it to acknowledge it. |
| 2026-12-24 | Changed (Wave 8a): the rules come from the one table of MOD-20, and the project chooses which run and how serious each is. New: a rule switched off keeps its acknowledgements and calls none stale; a rule made a problem opens its acknowledged findings again; the number of findings leaves out the empty fields (the owner's answer) and takes in the findings of a rule made a problem; `GET /api/findings` gives the first 100 open findings of a rule whole; `dp check` has `--fail-on`, prints one line for all the empty fields of a kind, and exits 1 on a finding of a rule made a problem; the number of dependents of a bottleneck candidate is a limit of its rule. |
| 2026-12-24 | Changed (Wave 31): a finding records all the elements it is about and a run lists what it could not tell, for design reviews of one part. A finding can be acknowledged from a row of a review. |
| 2026-12-24 | Changed (Wave 11): BMO's reviews are told the open findings of the part they look at, by title, IDs and rule; never an acknowledged one, and never the names of sensitive data. |
| 2026-12-26 | Built (Wave 19): the checks run on the whole model with what a role cannot see beside it, and a finding that is about a hidden part, names one or counts one is left out whole. |
| 2026-12-27 | Changed (Wave 13): contracts are found by the same run; "Mark as checked" answers such a finding and takes its acknowledgement away (MOD-21). |

## PRO-24 - The elements of a model can be taken as a CSV file

| Date       | Change |
| ---------- | ------ |
| 2026-12-20 | Added as a new entry and built (Wave 27): `dp export csv` and "Elements as CSV" in the Download menu, one row per element, one column per tag group, through the shared writer; a byte order mark only in a file; a project with a hiding rule is refused until Wave 19 adds `--as`. PRO-19 to PRO-23 are taken in this file, so the number is 24. |
| 2026-12-26 | Changed (Wave 19): a project in which a role has a "Cannot see" list is no longer refused; the CSV is made for the role named with `--as`, without what that role cannot see. |

## COD-14 - dp's own docs answer questions about dp, and dp context prints a pack

| Date       | Change |
| ---------- | ------ |
| 2026-12-18 | Added as a new entry and built (Wave 2b): dp's own docs and command help are a corpus searched without a model (`dp help`, the help card, `dp find`); "Ask about dp" answers from its top sections and cites them; `dp context` prints a pack. (This row was written on 2026-12-21: the entry had no section here until then.) |
| 2026-12-21 | Changed (Wave 5a): `where` joins the commands, `dp find --code`, `GET /api/code/search` and `GET /api/code/key` are named, and the text output of `dp find`, `dp help`, `dp context`, `dp bmo run` and `dp check` shows control and direction characters as spaces (`--json` exact). The help task's version is corrected to the code, `help@4` (the entry said `help@2`). |
| 2026-12-23 | Changed: the corpus also holds the user guide, which took the detailed parts of the README; a result in the help card opens and shows its whole section (at most 12,000 characters). |
| 2026-12-24 | Changed (Wave 11): `dp bmo run` prints the reviews of COD-18 row by row, with dp's own word beside each. |
| 2026-12-26 | Changed (Wave 19): `dp context` takes `--as ROLE`, and needs it when a role of the project has a "Cannot see" list. |
| 2026-12-26 | Changed (Wave 14b): `find` also shows what is in the files of the code folder and in the attached files, after its other results (COD-19); `dp find --json` has them as `files`, and `dp find` stores its index in `.dp/index/`. |
| 2026-12-26 | Changed (Wave 14b): the entry says that `dp context` does not search the code, so a run can hold pieces that its text does not show (COD-19). |
| 2026-12-27 | Changed (Wave 22): `dp context --write` writes the model as one file for coding agents, only when somebody asks for it (the open question of import-design.md, section 7, whether it should follow each apply, is answered: no). `dp context --for code` also prints the digests of the code. |
| 2026-12-29 | Changed (Wave 36): `GET /api/context` also gives a coding agent's view (`for=agent`), the part a file belongs to (`file=`) and the overview; `GET /api/find` takes `kinds` and `limit`; `dp context --for agent`. |
| 2026-12-30 | Changed (Wave 38c): `GET /api/help/news` gives what is new in the version that runs. The help search is on the pages of a hub too, so the line "Not built: a help-only search on a hub page" is gone. |

## COD-15 - A component keeps its key code: files and named things a person pins, checked against the code

| Date       | Change |
| ---------- | ------ |
| 2026-12-21 | Added as a new entry and built (Wave 5a): `dp.code.key` on an element (at most 12 `{path, name?, line?, note?}`), the checks (ok, moved, file-missing, name-missing, not-checked, outside-paths) with the stable rule IDs of Wave 6, `dp check` lines, `GET /api/code/key`, dp's hints, the Key code section of the element panel, BMO's `propose-key-code@1` with every row verified, and `--without keycode` in the export. It was part of COD-06 (key code, "not built (Wave 5)"). The definition cue and files per language stay not built (Wave 5b). |
| 2026-12-22 | Changed (Wave 5b): the checks go by the definition of the name when the file has one; the hint signal `entry` (looks like an entry point) is new and test files are never suggested as the longest; the section counts the element's code files per language. |
| 2026-12-23 | Changed (Wave 15a): the guided import asks for the files to open first, and an object of an import file may carry `keyCode`; dp checks every entry and leaves out what it does not find. |
| 2026-12-23 | Built (Wave 15b): at C3 BMO's prompt asks for up to 5 files per component to open first; they are key code in a draft, or suggestions in the guided import, where a file that is gone is not offered. The finding for a pin that stops matching stays not built (Wave 6). |
| 2026-12-23 | Changed: the reason "longest" of a suggested file is given only to the longest file of the element that no earlier signal named, among all its files, and not to the longest one left after others were pinned. |
| 2026-12-23 | Built (Wave 6): a pin that stops matching is a finding that a person can acknowledge (MOD-19). dp still never removes a pin. |

## COD-16 - Local model runtimes are supported, and each model has one context window

| Date       | Change |
| ---------- | ------ |
| 2026-12-22 | Added as a new entry and built (Wave 14a), from the owner's answers on local runtimes and the context window rule of the wave: the `openai-compatible` provider, one context window per model, Ollama's settings against silent cutting, the runtime's report of window and GPU share. |
| 2026-12-22 | Changed (Wave 33a): a chat question over the limit can be split into turns, and a turn refused as too long by the server stays open with the lower window shown. |
| 2026-12-22 | Changed (Wave 33b): an import or a label list over the limit can be asked in parts, which are also offered when material would be left out or the reply would be too long. |
| 2026-12-27 | Changed (the owner left the limits to be set for a budget of about $20 a month): the limit of the output sent to a cloud API has room for what the model thinks, above the reply's cap, and a run may take 280 seconds by default (was 180). |

## COD-17 - The guided import: dp asks questions about what the scan found, and the answers become a draft

| Date       | Change |
| ---------- | ------ |
| 2026-12-23 | Added as a new entry and built (Wave 15a), from the owner's answers Q15.1 to Q15.5 (word for word in the [wave review](waves/wave-15-review.md)); it was part of COD-02 (the guided interview, "not built (Wave 15)"). Not built: BMO's proposals as cards and BMO's own questions as the last group (part 15b). |
| 2026-12-23 | Built (Wave 15b): BMO's part. Its suggestions stand beside dp's proposals and are never approved by themselves; what only BMO found becomes a question ("BMO found these too", at most 50 per section); its own questions are the last section and are answered on the checklist. The newest answer per section is kept in `architecture/import/bmo-suggestions.json`, sealed with this computer's key and git-ignored (4 MB, 200 answers). With an answer that adds a thing only BMO found, `interview.json` stores what the question showed; with "No" only the choice. The entry said "No LLM takes part"; that now holds for dp's own questions. An answer that gives nothing new leaves the earlier suggestions. Closed paths, those on the import ignore list included, are judged by one rule when an answer is stored and on every look, also for what BMO says on dp's own questions. Changed: a rejection in the review of the draft keeps the answer it replaces (`was` in `interview.json`), and accepting the item gives it back; before, only what was typed stayed and the question had to be answered again. |
| 2026-12-23 | Changed (answer to OQ-COD-4): the keys 1 to 4 and 0 get no off switch, because they act only while the focus is on the question or on one of its answers. |
| 2026-12-23 | Changed (0.10.0): "Answers without a question" has every answer that hangs on a thing that is gone (its line, its description, its owner, its files), one entry per thing, and none that can count again by an answer or a new scan. While a draft is open, a question about something deleted on main stays open (`before` in `interview.json`). |

## MOD-20 - One table of rules, presets, and what a project switches on and off

| Date       | Change |
| ---------- | ------ |
| 2026-12-24 | Added as a new entry and built in part (Wave 8a), from the owner's answers Q8.1 to Q8.5 (in the [review file](waves/wave-08-review.md)): one table with the 41 rules of the findings and the checklist; the preset "C4 basics", on by default; the block `rules` in `designperspectives.json`; the Rules page; `dp check --preset` and `--fail-on`. Not built: the structural detectors and the other five presets (part b). |
| 2026-12-24 | Changed (Wave 8b): the five other presets are built, each off until a project switches it on, with 18 rules that read the model only: Structure, Data, Microservices, Event-driven and Security basics. The table has 59 rules. Taken from the list of further candidates: none, with the reasons in the entry. |
| 2026-12-24 | Changed (Wave 31): a design review runs the rules its rows need also where they are not on, never one a person switched off. |
| 2026-12-24 | Answer to OQ-MOD-4, the recommendation: the rule about waiting lines between containers that scale differently is planned feature A42, and not part of Wave 9. |
| 2026-12-24 | Changed (Wave 9): two more rules of dp's own, `structure/many-driving` and `decision/impact-unknown`. The table has 61 rules, 30 of them on in a new project. |
| 2026-12-24 | Changed (Wave 11): a decision can name a rule by its ID in its Compliance section. BMO's reviews and the question whether a decision is followed run the rules they need also where they are not on, never one a person switched off. |
| 2026-12-27 | Changed (Wave 13): five rules of dp's own about contracts (MOD-21), so 66 rules, 35 of them on in a new project. |
| 2026-12-28 | Added, not built (Wave 37), from the owner's answers of 2026-12-27 (word for word in the wave's review file): the rule `c4/unconnected` in "C4 basics", on by default. A step of a pipeline counts as a line; a catalog and a model without lines are left alone. |
| 2026-12-28 | Built (Wave 37): `c4/unconnected`, the sixth rule of C4 basics. The table has 67 rules, 36 of them on in a new project. An existing project can get new warnings from it. The row under "Decided, not built" is gone. |
| 2026-12-29 | Changed (Wave 32b): a refused limit is not folded away. |

## REC-06 - Reference notes beside the model: a library of patterns and anti-patterns, with a project's entry over the hub's

| Date       | Change |
| ---------- | ------ |
| 2026-12-19 | Added as a new entry and built (Wave 3): one Markdown file per note, the project's over the hub's, 15 starter entries. |
| 2026-12-24 | Changed (Wave 8a): each note has an address, and the Findings and Rules pages link a rule to the notes that name it. |
| 2026-12-24 | Changed (Wave 8b): eight of the 15 starter entries name rules in their front matter; notes a project already has stay as they are. |
| 2026-12-24 | Changed (Wave 31): notes can be rows of a design review, and those pre-selected for review are ticked at its start (REC-05). |
| 2026-12-24 | Changed (Wave 11): a note can be what BMO looks for in one part of the design (COD-18), which this entry listed as not built. "My notes" is never sent. |

## COD-18 - BMO reviews one part of the design: problems, accepted decisions and stars

| Date | Change |
| ---- | ------ |
| 2026-12-24 | Added as a new entry and built (Wave 11), from the answers Q11.1 to Q11.3 and C7 and the owner's three answers of this day (word for word in the wave's review file): "Use this answer" fills one row of a review by hand, and what is saved is the person's own answer; BMO also answers dp's own list of 12, while rows made from findings and rules stay dp's; the whole model is asked part by part, never at once. |
| 2026-12-26 | Changed (Wave 14b): where code of the part was left out or cut, `antipattern-review` gets pieces of it found by the words of each problem asked about (COD-19). `check-decisions` and `propose-ratings` do not search. |

## COD-19 - A word index finds code and documents by the words of a question

| Date | Change |
| ---- | ------ |
| 2026-12-26 | Added as a new entry and built in its first step (Wave 14b): the word index and its results in `find`. That dp uses a word index and no vector database was settled with the plan of the wave; the owner's answers of this day about the prompts are for the second step. |
| 2026-12-26 | Changed and built in its second step (Wave 14b), from the owner's answers of this day: BMO's prompts get pieces of code found by the words of the question. A question that names objects searches their code, one that names none the whole code folder, and files that git ignores are left out. |
| 2026-12-30 | Changed (Wave 38b): `GET /api/find?files=all` lists every file that matches, at most 200, each with at most five places; the search of the page asks for it when somebody wants to see all files. |

## MOD-21 - Contracts: what a line carries, who uses it, and who hears when it changes

| Date       | Change |
| ---------- | ------ |
| 2026-11-20 | Decided with the plan of Wave 13, not built. The owner's answers to Q13.1 to Q13.5 (word for word in the [review of Wave 13](waves/wave-13-review.md)): JSON only; the output of a service is its answers, its messages and the data it writes; the line of the one who uses it keeps what was checked; no e-mail or webhooks; four kinds of breaking change, and anything else is "impact unknown". |
| 2026-12-27 | Built (Wave 13), as a new entry. The owner's answer of this day: a mark keeps a fingerprint and a list of field names and types, so that dp can say what changed without reading git, and never a value. Different from the wave's plan: `dp.contract` is a list, because one relationship often carries several operations or messages; a mark is a merge unit of its own; marking also takes an acknowledgement away; `--fail-on breaking` also fails when a contract that was checked cannot be read. |
| 2026-12-27 | Changed and built, from the owner's answer to OQ-MOD-5, the recommendation (word for word in the [review of Wave 13](waves/wave-13-review.md)): a type that changed is breaking by direction, and no longer always. For what is received it breaks when a type can come that could not before, for what is sent when a type is not taken any more. Trade-off: fewer false alarms in CI, for a rule that is harder to explain than "the type changed". |

## PRO-25 - A downloaded picture of a diagram has a title and a key

| Date       | Change |
| ---------- | ------ |
| 2026-12-28 | Added as a new entry and built (Wave 37); no entry held the picture downloads before. The owner's answers of 2026-12-27 (word for word in the wave's review file): the title and the key can be left off, with a switch that is on by default; the title has the day of the download; marks of the app (comment counts, "N inside" and "open", the frame of a selected box, System Testing) stay out of the picture. Until then a picture was the bare diagram, with those marks in it. |
| 2026-12-29 | Changed (Wave 32b): a picture takes the theme on screen. |
| 2026-12-29 | Changed (Wave 38a): the focus on a selected box and the "leads to" badge stay out of a picture, and the status pills of a draft are in it. |
| 2026-12-30 | Changed (Wave 38c): a picture holds the letters of dp's typeface that it needs; before, it was drawn in the typeface of whoever opened it. |
| 2026-12-30 | Changed (Wave 38c): a picture is drawn as close up at every zoom, because the diagram on the screen now says less from far away (CAN-13). |

## Answered questions and where they went

The review questions of 2026-11-20 (D, N, Q and U numbers) were answered in the entries PRO-15 to PRO-20, which no longer exist as entries. The table says where each answer is now.

| Question                                                                                                                                                           | Where it is now                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-K1, Q-K2, Q-K3 (checklist: viewers, assumptions, CI reach)                                                                                                       | REC-05 (the permission in SEC-04; decisions citing assumptions in REC-04); assumptions and the "wrong" state are not built (Wave 3)                                                                                       |
| Q-C1, Q-C1b (no fixed token cap in chat; refuse only above the context window)                                                                                     | COD-09 (size shown before sending, no fixed cap) and COD-16 (the context window)                                                                                                                                          |
| Q-C3 (flow-step chaining kept)                                                                                                                                     | deleted; the behaviour is in the code                                                                                                                                                                                     |
| Q-T4 (saved test cases)                                                                                                                                            | private local notes; they stay after 1.0.0                                                                                                                                                                                |
| Q-O3 (no next routing stage until a real diagram shows a problem)                                                                                                  | planned_features.md (line routing, stage 2) and "Later features" in waves/README.md                                                                                                                                       |
| Q-B6 (one "needs a look" rule for the home list and the badge)                                                                                                     | CAN-10                                                                                                                                                                                                                    |
| **D1** static export timing                                                                                                                                        | PRO-18 and [Wave 21](waves/wave-21-review.md)                                                                                                                                                                      |
| **D2** accounts                                                                                                                                                    | PRO-01 and SEC-04 (local users file); hosted accounts: planned_features.md A6 (after 1.0.0)                                                                                                                               |
| **D5** opening a local file                                                                                                                                        | SEC-03                                                                                                                                                                                                                    |
| **D7** release process                                                                                                                                             | [CONTRIBUTING.md](CONTRIBUTING.md#making-a-release)                                                                                                                                                                       |
| **D9** shared working tree                                                                                                                                         | [CONTRIBUTING.md](CONTRIBUTING.md#more-than-one-session-in-one-checkout)                                                                                                                                                  |
| **D15** "needs a look" alignment                                                                                                                                   | CAN-10 (the home list alignment is not built)                                                                                                                                                                             |
| **D4** the scope of 1.0.0, item by item                                                                                                                            | The PRO-20 row of this file lists where each item went; the short form is "The line, item by item" in [product-vision.md](product-vision.md); the one new piece of work is planned_features.md A8                         |
| **D6** credentials in plain text without a key (answered: encrypted)                                                                                               | SEC-07; planned as planned_features.md A7                                                                                                                                                                                 |
| **D16** release for the static export, **D17** what it includes by default, **D18** single-file shape, **D19** hub export                                          | PRO-18 (defaults, folder and single file from one second build target, one project per export); the hub export as one site is in planned_features.md; detail in [Wave 21](waves/wave-21-review.md)                 |
| **N1** skip folders, **N3** layered folders, **N6** readiness report                                                                                               | COD-02, and COD-17 for the question about layers (built, Wave 15a)                                                                                                                                                                                                          |
| **N2** entry points, **N4** manifests, **N5** extension list                                                                                                       | COD-06 (Wave 5)                                                                                                                                                                                                           |
| **N7** who owns the level rules                                                                                                                                    | [import-design.md](import-design.md)                                                                                                                                                                                      |
| **N8** pinned key code that stops matching                                                                                                                         | MOD-19 (built, Wave 6)                                                                                                                                                                                       |
| **N9** Wave 14, **N10** the 0.8.0 split                                                                                                                            | history; release groups are in waves/README.md                                                                                                                                                                            |
| **N11** "needs an LLM" labels                                                                                                                                      | COD-02 (built, Wave 15a)                                                                                                                                                                                                          |
| **N12**, **N15** context limits and where the window comes from                                                                                                    | COD-08                                                                                                                                                                                                                    |
| **N13** digests                                                                                                                                                    | COD-13 ([Wave 22](waves/wave-22-review.md))                                                                                                                                                                               |
| **N14** the assumption work                                                                                                                                        | REC-05 and REC-04 (Wave 3)                                                                                                                                                                                                |
| Q-A1: how to open the demo in Structurizr's tools                                                                                                                  | [manual-test-plan.md](manual-test-plan.md#30-structurizr-check-the-steps-behind-mt-draft-167), section 30                                                                                                                 |
| Unverified facts, what was never run or measured (U1 to U25, later U26 and U27)                                                                                    | [manual-test-plan.md](manual-test-plan.md#29-unverified-facts-what-was-never-run-or-measured), section 29, with a Result column; related gap rows in section 28                                                           |
| The verdict on all 81 questions of the stage reviews                                                                                                               | The deleted `reviews.md`, last section "Where every question went" (`git show 24bbca1:docs/reviews.md`); the stage limits it listed are section 31 of the [manual test plan](manual-test-plan.md#31-known-limits-by-area) |
| **D3** (the 0.6.0 release change), **D8** (where `.gitlab-ci.yml` lives), **D10** (a permission in `.claude/settings.json`), **D11** (the code map in `CLAUDE.md`) | Chores, now in the wave files. D3 has its steps in [CONTRIBUTING.md](CONTRIBUTING.md#making-a-release)                                                                                                                    |
| **D12** (`docs/determinism.md` does not exist yet), **D13** (Prettier is enforced), **D14** (the demo web app page)                                                | Closed: stated in [waves/README.md](waves/README.md), in the STK-05 and RUN-08 rows of this file                                                                                                                          |

## CAN-13 - Selecting a box shows what it is connected to, and a box leads to everything about it

| Date       | Change |
| ---------- | ------ |
| 2026-12-29 | Decided, not built (Wave 38a), from the owner's answers of this day (word for word in the wave file): the fading happens on every selection, with a switch in the Key. |
| 2026-12-29 | Built (Wave 38a): the focus on the selected box, the menu of what a box leads to, and the three tabs of the element panel. The row under "Decided, not built" is gone. |
| 2026-12-29 | Changed before the merge (Wave 38a), from the owner's marks on the pictures (word for word in the wave file): the lines of a selected box keep the colour of their kind, so the colours for in and out are gone; the bar of quick edits can be moved and keeps its place; a neighbour says how many lines it has only from two on. Trade-off: the direction of a line is told by its arrowhead, the glow and the words, and no longer by a colour. |
| 2026-12-30 | Changed (Wave 38c), from the owner's answer of this day (word for word in the [review file](waves/wave-38-review.md)): a diagram that is zoomed out says less and says it larger, in three levels and with no switch. Before, a box said the same at every zoom, only smaller. Trade-off: from far away the description, the technology and the labels of lines are not on the screen, and a person has to zoom in, point at a line or select a box. |

## DRF-08 - In a draft, each object says what becomes of it; main never holds a status

| Date       | Change |
| ---------- | ------ |
| 2026-12-29 | Decided, not built (Wave 38a), from the owner's answers of 2026-12-19 (a status in a draft only) and of this day (at apply, a follow-up is offered for each object marked Deprecated, and the mark ends with the draft). |
| 2026-12-29 | Built (Wave 38a): the four statuses of a draft, the mark Deprecated on elements and the follow-ups at apply. The row under "Decided, not built" is gone. |
| 2026-12-29 | Changed before the merge (Wave 38a), from the owner's marks: with the Changes overlay on, a box marked Deprecated stays at full strength. |

## MOD-22 - The model as tables, and what one element depends on

| Date       | Change |
| ---------- | ------ |
| 2026-12-29 | Added as a new entry (Wave 38b), from the owner's answers of this day (word for word in the wave file): one cell at a time is edited; "No line" and "In no flow" take the place of a filter "in no diagram", which would never find anything; Dependencies looks one step far. |
| 2026-12-29 | Built (Wave 38b), and the entry says what the code settled: the lines have a filter "No label" and can be edited too (label and technology); "In no flow" is not offered in a model with no flow; each filter for an empty field is one function with the rule that looks for the same; the name, description and technology of a linked copy stay text. |

## CAN-14 - One search finds everything, and shows what was opened last

| Date       | Change |
| ---------- | ------ |
| 2026-12-29 | Added as a new entry (Wave 38b). No entry held the search before: it looked at names, descriptions and technologies of elements, at diagrams and pages. |
| 2026-12-29 | Built (Wave 38b), and the entry says what the code settled: a part of a word is found in descriptions and technologies too, not only in names; roles are listed only for who may manage people; at most 8 diagrams a project are kept as opened last, of the main model only; owners, tags and characteristics are not searched. |
| 2026-12-30 | Changed (Wave 38b): what is called exactly what was typed stands above all other groups, also when a later answer brings it; before, an answer only added groups below. The help rows are from the user guide, the how-to for drafts, the README, the commands and the help card (`docs=use`); before, also from the security model, the changelog and these decisions. |
| 2026-12-30 | Changed (Wave 38b): a button beside the heading of a kind shows all of it, up to 1,000 of a kind that the server finds and 200 files; before, the heading said how many more match, and only another word led to them. |

## MOD-23 - A technology shows its logo, in its own colours, before its name

| Date       | Change |
| ---------- | ------ |
| 2026-12-30 | Added as a new entry (Wave 38c), from the owner's answer of this day: "Bring in all the official logos of famous technologies not just coding languages but also services such as Azure, AWS, Databricks, etc". So they are shown unchanged, in their own colours. Before, the wave planned small logos in one colour, and left them out when the terms of 26 owners had been read and only 7 allowed that. Trade-off: some owners ask for permission first, and dp has not asked. |
| 2026-12-30 | Built (Wave 38c), and the entry says what the code settled: 442 logos in a file of its own, the exact name decides, a tile behind a logo that could not be seen, and an export has only the logos of its model. |

## COD-20 - BMO can ask Claude Code on the person's computer, with their own Claude plan

| Date | Change |
| ---- | ------ |
| 2026-12-30 | Decided and built. The owner asked for a way to use their Claude subscription with BMO that is as simple as the other LLMs, and expects most people to choose it. Their answers: release it; Claude only answers, with no files and no tools; build it right after Wave 38c, as a change of its own. The rule for one person, the look and the question before anything is saved, and the record outside the project were added while building it. |

## PRO-26 - The short name of the product is dP

| Date | Change |
| ---- | ------ |
| 2026-12-30 | Decided and built, on the owner's word: "Whenever you are referring to designPerspectives as dp call it dP instead", for the app and the documents too, as a change of its own. Until then the app and the documents said "dp". |
| 2026-12-30 | On the owner's word the command works in a terminal however the two letters are written. Tried in a throwaway installation: on a Mac it did already, and a package with all four names could not be installed there. |

## Old DEC numbers

| DEC number | Topic number | Title in the DEC-numbered version                                                                                                |
| ---------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| DEC-001    | PRO-01       | Licence, user model and LLM default                                                                                              |
| DEC-002    | PRO-02       | Scope of ambition (from the first design round)                                                                                  |
| DEC-003    | PRO-06       | Design decisions state their trade-offs                                                                                          |
| DEC-004    | PRO-03       | Build for our own system first                                                                                                   |
| DEC-005    | PRO-04       | Rethink from scratch toward a usable proof of concept                                                                            |
| DEC-006    | STK-01       | Local web app started by one command                                                                                             |
| DEC-007    | STK-04       | Native model file is a Structurizr workspace plus a sidecar                                                                      |
| DEC-008    | MOD-11       | Engineer is the default lens                                                                                                     |
| DEC-009    | PRO-07       | Reuse the existing GitHub repository                                                                                             |
| DEC-010    | MOD-08       | Diagram content is computed from the model                                                                                       |
| DEC-011    | MOD-12       | Active lens is remembered per browser                                                                                            |
| DEC-012    | STK-02       | All-TypeScript stack                                                                                                             |
| DEC-013    | MOD-14       | Dark theme only, with overlays for characteristics and cost                                                                      |
| DEC-014    | STK-03       | Built UI is committed                                                                                                            |
| DEC-015    | PRO-08       | Docs for this repository                                                                                                         |
| DEC-016    | DRF-01       | Drafts are folders with a base copy; applying is a three-way merge                                                               |
| DEC-017    | DRF-04       | The model version is chosen per request                                                                                          |
| DEC-018    | DRF-05       | Git versions are read with the git command line                                                                                  |
| DEC-019    | MOD-06       | Deployment diagrams come next, on the native Structurizr deployment model                                                        |
| DEC-020    | PRO-12       | MCP server moves to a "Future stage"                                                                                             |
| DEC-021    | MOD-01       | Groups are model objects                                                                                                         |
| DEC-022    | MOD-07       | Deployment first cut                                                                                                             |
| DEC-023    | MOD-02       | Shared resources are modelled as their own container or system                                                                   |
| DEC-024    | PRO-13       | Sharing: read-only serve now, static export after the deployment stage                                                           |
| DEC-025    | MOD-03       | Groups can nest                                                                                                                  |
| DEC-026    | COD-01       | Stage B (codebase to model) moves to the Future stage [superseded by 051]                                                        |
| DEC-027    | MOD-04       | One group per element; tags for other dimensions                                                                                 |
| DEC-028    | PRO-14       | Stage order after Deployment                                                                                                     |
| DEC-029    | PRO-09       | Research on other tools is allowed; naming them is not                                                                           |
| DEC-030    | SEC-01       | Request protection for the local server                                                                                          |
| DEC-031    | SEC-02       | Hidden paths are off limits                                                                                                      |
| DEC-032    | DRF-02       | Apply writes code first, then the model, with rollback                                                                           |
| DEC-033    | CAN-01       | In-app dialogs replace browser prompt and confirm                                                                                |
| DEC-034    | STK-05       | ESLint enforced, Prettier configured but not enforced                                                                            |
| DEC-035    | CAN-02       | Add-and-connect, readable IDs, several boxes, one lens per project                                                               |
| DEC-036    | HUB-01       | A new project starts empty; the sample model is opt-in                                                                           |
| DEC-037    | MOD-05       | Elements can change parent; drafts treat a move as a change to the element                                                       |
| DEC-038    | MOD-13       | Architect and Overview built-in lenses; default lens depends on the model                                                        |
| DEC-039    | CAN-09       | The UI applies only the newest response and rechecks the model on window focus                                                   |
| DEC-040    | DRF-03       | Drafts record an author and show how far main has moved                                                                          |
| DEC-041    | SEC-04       | Optional sign-in with three roles; edit rights enforced on the server                                                            |
| DEC-042    | CAN-05       | Layout is built from rows that wrap, with measured insets; the canvas keeps a minimum width                                      |
| DEC-043    | RUN-01       | Sample data on relationships and connector stages                                                                                |
| DEC-044    | RUN-04       | Live UI inspector: the running app framed through a local proxy, calls matched to endpoints on relationships [superseded by 074] |
| DEC-045    | RUN-02       | Observed data stays masked, including personal financial data                                                                    |
| DEC-046    | RUN-03       | Trace files are read from a folder and laid over the model                                                                       |
| DEC-047    | COD-04       | Backtracking from a step: data, code, functions and history                                                                      |
| DEC-048    | RUN-08       | The demo gets a made-up git history and a running web app [half superseded by 074, 077]                                          |
| DEC-049    | REC-01       | Comments, ideas and questions live in their own file, open to every role                                                         |
| DEC-050    | REC-04       | Decision records: one Markdown file per decision, part of the model                                                              |
| DEC-051    | COD-02       | Stage B import: BMO, a purpose-built import file, one C4 level at a time, no inferred labels                                     |
| DEC-052    | CAN-06       | Lines use right angles, go around boxes and spread out on each side of a box                                                     |
| DEC-053    | HUB-03       | A home page above the diagrams                                                                                                   |
| DEC-054    | HUB-04       | A hub serves several projects: `dp serve --hub DIR`                                                                              |
| DEC-055    | HUB-06       | Shared elements live once in a catalog; projects keep linked copies; data is listed with who reads and writes it                 |
| DEC-056    | SEC-06       | Integration credentials: kept by the server, outside git, write-only, optionally encrypted                                       |
| DEC-057    | HUB-07       | In a hub, roles are per project, and catalog copies follow the catalog automatically                                             |
| DEC-058    | DRF-06       | History: what each commit changed in the models (git read-only)                                                                  |
| DEC-059    | WRK-01       | First use of the credentials: linked work status from GitHub                                                                     |
| DEC-060    | SEC-05       | "No access" to a hub project                                                                                                     |
| DEC-061    | CAN-07       | Default line shape per diagram, lanes, and Make room / Spread out                                                                |
| DEC-062    | STK-06       | Files are grouped by area with plain names                                                                                       |
| DEC-063    | PRO-15       | Answers to the open review questions (release 0.4.0)                                                                             |
| DEC-064    | COD-03       | What an import file cannot vouch for itself, and what the import and BMO code will not read or keep                              |
| DEC-065    | COD-08       | BMO: where it runs, who may run it, and how an import draft is applied                                                           |
| DEC-066    | STK-07       | Repository layout: a short root, one demo folder, one tests folder, readable names                                               |
| DEC-067    | CAN-03       | A change by hand moves only what it touches                                                                                      |
| DEC-068    | MOD-09       | A diagram's cost is the cost of what it is about                                                                                 |
| DEC-069    | COD-05       | The code level shows where a connection enters and leaves the code                                                               |
| DEC-070    | REC-02       | Notes placed on a diagram                                                                                                        |
| DEC-071    | CAN-08       | Lines can be shaped by hand, and near-straight lines are straight                                                                |
| DEC-072    | CAN-04       | Changing several objects at once is one edit                                                                                     |
| DEC-073    | COD-09       | BMO chat: questions about named objects, every message previewed                                                                 |
| DEC-074    | RUN-05       | The live UI inspector and the demo web app are removed                                                                           |
| DEC-075    | RUN-06       | System Testing mode: pause and change live calls on the diagram                                                                  |
| DEC-076    | RUN-07       | Where something runs: `dp.run.url`                                                                                               |
| DEC-077    | RUN-09       | The demo gets a small runnable system                                                                                            |
| DEC-078    | MOD-10       | Only a missing diagram opens the landscape                                                                                       |
| DEC-079    | CAN-10       | "Needs a look" is one rule, and a proposed decision is part of it                                                                |
| DEC-080    | CAN-11       | A bell with what waits now and what was shown earlier                                                                            |
| DEC-081    | HUB-02       | New project asks before it uses a model that is already in the folder                                                            |
| DEC-082    | HUB-05       | A new hub starts with the demo project                                                                                           |
| DEC-083    | MOD-15       | A diagram has colour of its own: lines by connection kind, a hue per pipeline, a tint per kind of box                            |
| DEC-084    | REC-05       | A checklist next to the model: starter lists, checks dp makes itself, and BMO's questions                                        |
| DEC-085    | WRK-02       | Linked work from GitHub, GitLab, SonarQube and Jira, pushed from CI, pinned anywhere                                             |
| DEC-086    | WRK-03       | A Work page for every pinned item                                                                                                |
| DEC-087    | WRK-04       | The severity mapping is a model setting, explained and edited on the Work page                                                   |
| DEC-088    | WRK-05       | Work across projects on the hub pages                                                                                            |
| DEC-089    | PRO-10       | CI runs on GitLab, on Linux                                                                                                      |
| DEC-090    | PRO-05       | Version 1.0.0 is software architecture only, with twelve features; releases stay inside 0.5.x                                    |
| DEC-091    | DRF-07       | dp may commit the architecture folder, on request or when a draft is applied [planned, not built]                                |
| DEC-092    | REC-03       | Sticky notes are model data, and BMO always reads notes and comments [planned, not built]                                        |
| DEC-093    | COD-10       | BMO works without an LLM [planned, not built]                                                                                    |
| DEC-094    | COD-11       | BMO can reach everything the UI shows [planned, not built]                                                                       |
| DEC-095    | SEC-03       | A referenced local file opens in the system's default app, with limits [planned, not built]                                      |
| DEC-096    | COD-06       | dp finds code by search, pins key code, and reads imports and definitions with one generic regex reader [planned, not built]     |
| DEC-097    | COD-07       | Architecture drift is parked; Wave 6 builds findings and acknowledgements only [planned, not built]                              |
| DEC-098    | PRO-11       | Releases follow SemVer as 0.X.Y, and the changelog lists only what is built and tested                                           |
| DEC-099    | PRO-16       | Answers to the open questions of 2026-11-20 (Part 1 of open-questions.md)                                                        |
| DEC-100    | PRO-17       | Answers to the open questions of 2026-11-20, part 2 (D1, D2, D5, D7, D9, D15)                                                    |
| DEC-101    | SEC-07       | Credentials are always encrypted at rest                                                                                         |
| DEC-102    | PRO-18       | The static export: release, defaults, shapes and hubs (D16 to D19)                                                               |
| DEC-103    | PRO-19       | Code import and BMO choices, and the 0.8.0 split (N1 to N15)                                                                     |
| DEC-104    | PRO-20       | The scope of 1.0.0, item by item (D4, the scope review)                                                                          |
| DEC-105    | PRO-21       | A finished wave is replaced by its review file                                                                                   |
| DEC-106    | PRO-22       | The first release group is split, and Waves 23 to 27 are added from the planned features                                         |
| DEC-107    | PRO-23       | The second look at the waves: a real-run gate, the context window rule, Waves 28 and 29, moves and the deleted parked waves      |
