# Checklist before release 1.0.0

Status: written 2026-11-20. This is the "1.0.0 checklist" that [CONTRIBUTING.md](CONTRIBUTING.md#making-a-release) and the ideas list (I2.0) refer to. Tick a box only when the check was made, and write the date and the result next to it. A box that cannot be ticked is either fixed or named in the release notes; it is never ticked on trust.

**Reading the marks.** _Fact_ items cite where the requirement comes from (a decision entry, a file or a wave). [Proposal] items are my reading of what 1.0.0 should mean and are the owner's to accept, change or drop.

**Where things stand on 2026-11-20** (sources: [waves/README.md](waves/README.md), `package.json`, `git tag`): `package.json` and the README say 0.5.0; there are no git tags; 0.6.0 is built but its release change is not made; no wave is built. Everything below is therefore still ahead.

---

## 1. Decisions the owner still owes

- [x] **Scope of 1.0.0**, decided item by item; the summary is in [product-vision.md](product-vision.md), "The line, item by item". Changed since: feature J is git hosting (a project's history in its own repository, pushed on request); linked work with external tools leaves 1.0.0 entirely; System Testing is in as basic testing of calls between services, on by default; BMO is on by default; roles are defined per project with their own permissions.
- [ ] Apply the answers: the waves, the product vision and the manual test plan match the decided scope (items hidden or marked "later" are hidden, not deleted). [Proposal] The docs are updated before the waves start; the code changes that come first are the pre-wave batch (linked work removed, BMO on by default after Wave 23, the comments and checklist file formats, ratings in quarter steps). The manual test plan follows the waves.
- [ ] **What 1.0.0 promises to keep stable** [Proposal]. SemVer says 1.0.0 is the point where the public surface stops changing without a major version. Write down and put in `docs/decisions.md` and CONTRIBUTING.md which of these are in the promise: the `dp` command names and flags, the `/api/*` routes, the exit codes of `dp check`, the import file schema v1, and the file formats. **The file-format promise:** `workspace.json` and `designperspectives.json` (with the `dp.*` properties) keep opening from 0.6.0 on, with a fixture for each released version (Wave 28a); dP's own files (decision files, comments, checklist, role files) are promised from the release candidate of 1.0.0, after their formats are settled (comments and checklist as one file per thread and per item). Its enforcement is the public-surface snapshot of Wave 28a.
- [ ] Answer or consciously defer every question in [open_questions.md](open_questions.md). U26 (the BMO check of the folder-skip list) is a check, not a question.

## 2. Everything in scope is built, tested and released

_Fact:_ the twelve features A to L of [product-vision.md](product-vision.md), the waves in [waves/README.md](waves/README.md), and the releases it lists (0.6.1 to 0.15.0).

- [x] 0.6.0 released: version bump in `package.json` and the README, changelog section, tag, GitHub release (PRO-11, "Making a release"). Checked on 2026-12-23: the tag is on `main`, `package.json` at the tag says 0.6.0, and the release notes are the changelog section word for word. It has no package attached; that began with 0.6.1.
- [ ] Waves of each group built, merged to `main`, with a review file `docs/waves/wave-NN-review.md` and the wave file deleted ([waves/README.md](waves/README.md#closing-a-wave)): 0.6.1 (23, 28a), 0.7.0 (26, 24, 21a), 0.8.0 (1, 30, 2, 25), 0.9.0 (3, 16, 4, 27, 32a, 34), 0.10.0 (5, 14a, 33, 15), 0.11.0 (6, 7, 8, 31), 0.12.0 (9, 11, 18, 17, 19), 0.13.0 (14b, 13, 22, 20), 0.14.0 (37, 21b, 29, 36), 0.15.0 (32b, 35, 38, 28b). Wave 28a has no release of its own: it ships with the next release after it is merged.
- [ ] 0.6.1, 0.7.0, 0.8.0, 0.9.0, 0.10.0, 0.11.0, 0.12.0, 0.13.0, 0.14.0 and 0.15.0 each released the same way, in order. Checked on 2026-12-29 for 0.6.1, 0.7.0, 0.8.0, 0.9.0, 0.10.0, 0.11.0, 0.12.0, 0.13.0 and 0.14.0: each has its tag on `main`, a GitHub release with the changelog section word for word, and the package attached.
- [ ] Each feature, one line each, works end to end on the demo and on a real project:
  - [ ] A C4 modelling (five levels, flows, conditions and variants; a key on every diagram, and a title and that key on a downloaded picture)
  - [ ] B Single source of truth (every diagram computed from the one model)
  - [ ] C Change proposals (drafts, apply, rebase and merge editor, coding plan)
  - [ ] D Lenses (Engineer, Architect, DevOps, Security, Business; a role's hidden tags are removed on the server from every read, diff, export and BMO prompt)
  - [ ] E Collaboration (sign-in with permissions, roles defined per project, notes, comments, images and files; changes shared through git)
  - [ ] F Contracts between services
  - [ ] G Decisions (ADR page)
  - [ ] H Codebase import (scan, search, key code, guided interview)
  - [ ] I Architecture commits (History, Commit button, `dp commit`)
  - [ ] J Git hosting (a project's architecture history in its own repository, pushed on request; never a force-push)
  - [ ] K Shared catalog and reference library
  - [ ] L BMO (cited answers, findings, metrics, rules, reviews)
- [ ] The static HTML export works on the demo: a folder opens from disk and from a web host, the single file opens by itself, the review report lists what leaves the machine and refuses secret-looking values, the output is byte-stable; by default it holds comments, the C4 information, costs and local paths to attachments (not the attached files). _Fact:_ PRO-18 puts it in 1.0.0; [Wave 21](waves/wave-21-review.md).
- [ ] System Testing is listed as a feature line, "basic testing" of calls between services, and works on the demo (RUN-06): on by default, local targets only, nothing forwarded without an intercept point a person opens, and never described as debugging. The README, the demo tour and the security model say so. Built in Wave 29; a person has not checked it yet.
- [ ] BMO is on by default: dP asks for an LLM only when a feature that needs one is used, plus a quiet line on the home page; nothing is sent without a connected LLM and a previewed hash (PRO-01, COD-08; [Wave 25](waves/wave-25-review.md)).
- [ ] The demo shows all the major features, and its tour has a stop for comments, the checklist, the Decisions page, the home page and the catalog (the demo hub). The tour has no linked-work stop.
- [ ] **How a project starts.** Creating a project offers the ways to start: from existing code with an LLM (recommended), from existing code with the scan only, by hand, and by hand with LLM help, as well as the demo and a copy of another project. Each way works on a clean install; a choice that needs an LLM says so when no LLM is set up. (Only once this is accepted as a decision; until then it is a question.)
- [ ] Nothing parked or "not built yet" is described as working anywhere: README, in-app text, manual test plan section 27. _Fact:_ risk storming, runtime telemetry (the former Waves 10 and 12, now designs in the ideas list) and architecture drift are parked.

## 3. Automated gates

- [ ] `npm run ci` ends with "All CI checks passed" on the release commit, and `static/`, `demo/` and `tests/TESTS.csv` are unchanged from what is committed. _Fact:_ CONTRIBUTING.md, "Making a release", step 3.
- [ ] **The GitLab pipeline has run at least once and passed, on Node 20 and Node 22 on Linux.** It never has. _Fact:_ `.gitlab-ci.yml` says "NOT RUN YET"; manual test plan U7, U16.
- [ ] No test is skipped or marked flaky without a written reason. Browser tests run on a machine with Chromium (`npm run test:browser`).
- [ ] `npm audit` (production and dev dependencies) has no high or critical finding, or each one is explained. Dependencies are pinned by `package-lock.json`. [Proposal]
- [ ] The test list `tests/TESTS.csv` is current and every test file starts with its one-line purpose comment. _Fact:_ CLAUDE.md, Tests.

## 4. Real-world checks that have never been run

_Fact:_ these are in the manual test plan, section 29 ("Unverified facts"), and section 19 ("Install checks that only the owner can run"). Write each result in the plan's Result column. Which ones **block** 1.0.0 is a [Proposal]: those marked "blocks".

**Install and platforms**

- [ ] **Blocks.** Install from the release's package on a clean machine: `npm install -g https://github.com/AbhishekR3/designPerspectives/releases/download/v1.0.0/designperspectives-1.0.0.tgz`, then `dp --version`, `dp init --demo demo-check`, `dp serve demo-check` (U17, MT-DRAFT-165). Run at each release since 0.6.1 on the development computer, never on a clean one. (An install from the git address fails on npm 10, see [CONTRIBUTING.md](CONTRIBUTING.md#making-a-release).)
- [ ] dP supports macOS and Linux only; Windows is not supported. One macOS and one Linux machine, the latest Chrome, Firefox and Safari for the UI (manual test plan section 25).

**BMO**

- [ ] **Blocks.** One real run with each backend you ship: the Claude API, the OpenAI API and Ollama (U1, U3). Check the default model ids against each provider's current list first (U2). **The first of these runs is the real-run gate of [Wave 1](waves/wave-01-review.md)** (one route the owner uses, before the wave closes); the other providers stay here.
- [ ] Run the C3 candidate task on a real repository to check the folder-skip list, and record whether BMO was on (U26).
- [x] Read the context window from a running Ollama server before dP relies on it (U27): done on 2026-12-22 with Ollama 0.40.23 and gemma3:1b ([manual-test-plan.md](manual-test-plan.md), U27).
- [ ] **Blocks.** A BMO evaluation run with a real model ([Wave 30](waves/wave-30-review.md)): `dp bmo eval --preview` and `--yes-send HASH` for each backend you ship (handoff, the Claude API, the OpenAI API, Ollama), with the summary of each written into the release notes or the review, and the harness section of `docs/determinism.md` written and current.
- [ ] **Blocks.** BMO gives more right answers than in the comparison of December 27 and 28, 2026 (the owner's requirement, 2026-12-27). To beat, with the default model Claude Sonnet 5.6 and the form of the answer enforced: 74 of 153 answers fully right, and 27 of 36 verdicts in BMO's reviews right ([user guide](user-guide.md#choosing-a-model)). What has to be reached, on which cases and by which changes is open: **OQ-COD-5** in [open_questions.md](open_questions.md). Not planned in any wave yet.
- [ ] A design review is walked both by hand ([Wave 31](waves/wave-31-review.md), built) and with BMO ([Wave 11](waves/wave-11-review.md), built) on the demo.

**Git hosting** (feature J)

- [ ] Push a project's history to its own GitHub repository and to one other git service: the push uses git's own credentials first and a sealed token as fallback, never force-pushes, and is refused with "pull first" when the remote has commits the project lacks. Test connection (`git ls-remote`) says works, refused, can't reach or locked.

**Import at scale**

- [ ] **The guided import on a real codebase** (COD-17, [Wave 15](waves/wave-15-review.md)). The owner walks it on a codebase of their own, with the rows MT-DRAFT-474 to 522 of the [manual test plan](manual-test-plan.md): the questions about the system, C1, C2 and one container at C3, each to an applied draft, once without an LLM and once with BMO's suggestions. Write down the number of questions, those that made no sense or were asked twice, what was missing from the diagrams, and the date. Known on this repository: its own `demo/` folder (sample code) is asked about like any other code; leave such a folder out in step 1.
- [ ] `dp scan --plan` on three real repositories of different sizes; compare the guessed limits with the effort you actually spend (U10, U13, U14).
- [ ] A real large model through the BMO preview, to test the context limits (U11, U12, U24).

**System Testing** (in 1.0.0 as basic testing, on by default, RUN-06; basic trace files are in 1.0.0, RUN-03; detailed trace analysis comes after)

- [ ] One run against a service of your own for the cases dP passes through unverified: HTTPS, HTTP/2, gRPC, WebSocket, large and compressed bodies (U9). Two people editing one model (one workspace file) is part of the real-run gate of Wave 1.

## 5. Security

_Fact:_ the security model is in [CONTRIBUTING.md](CONTRIBUTING.md); manual test plan sections 16 and 20.

- [ ] `/security-review` run on the whole of `main`, not only on the last branch. Every finding is fixed or named in the notes. [Proposal]
- [ ] Credentials are always encrypted at rest (SEC-07, planned as [planned_features.md](planned_features.md) A7): built and tested, or the release notes say plainly that they are not. Backup is one passphrase-protected bundle made by `dp credentials backup`.
- [ ] The COD-03 rules are re-checked against the code: review levels come from typed text only; secret values are masked before anything is sent (the preview lists what was masked); a "send as it is" override is per run, shown in the preview and covered by its hash, never for the credential store or `.dp/`; BMO opens nothing outside the code folder except one file a person picks for one run; the handoff folder and typed descriptions are git-ignored.
- [ ] Every non-GET route has a `ROUTE_RULES` entry in `src/server/auth.ts` (a test enforces it). Every new route and outbound call is in the security model section. _Fact:_ waves/README.md, "Required in every wave".
- [ ] Defaults: the server binds `127.0.0.1`; sign-in, sessions, permissions and `--read-only` behave as documented; the Host and cross-site checks and the JSON-only rule hold.
- [ ] Outbound calls go only to pinned hosts: BMO's LLM providers and git hosting (on request). The linked-work refresh is gone. The System Testing target allow-list is this machine only by default.
- [ ] Masking limits are stated where a person can see them: values are hidden by field name only (U20). A hand-written `hub.json` is trusted (U21): accept in writing, or add the check.
- [ ] No secret in the repository or its history (`git log -p` search for keys and tokens); `.dp/` and `local/` are git-ignored; the static export review refuses secret-looking values.
- [ ] How to report a security problem is in CONTRIBUTING.md and the supported-versions rule names 1.0.x.

## 6. Quality of use

- [ ] **Accessibility.** One keyboard-only walkthrough of the main tasks (model, draft, decision, import) and one automated audit. Screen-reader names, focus traps in dialogs, canvas editing by keyboard and colour contrast are unchecked; narrow widths under 760 px are unsupported (U18, CAN-05). Either fix or state the limits in the README. [Proposal] **Built as [Wave 28b](waves/wave-28-quality-for-1-0.md)** (an automated audit of every screen and of the exported file, a keyboard-only walk, fixes, the known limits stated in the README). The audit covers both themes, dark and light (MOD-14).
- [ ] **Scale** (the test is [Wave 28a](waves/wave-28-quality-for-1-0.md): a generated model with time budgets; this item is the number written down). A 100+ container model: open, edit, undo, check, the checklist rules and the first load stay usable (U24, manual test plan section 23). Number written down.
- [ ] **Benchmarks** ([Wave 35](waves/wave-35-benchmarks.md)): performance, security, deployability and fit for the software development life cycle. The benchmark numbers are in the README and the release notes, each with its N, method and date; no number a run did not produce, and none compared with other tools.
- [ ] **Failure modes** in manual test plan section 22 and **concurrency** in section 21 are walked, including two browser tabs and a change on disk while the server runs.
- [ ] The demo tour runs from a fresh install without a step that needs a file outside the package (`npm run dp -- serve --demo`).
- [ ] Open the demo on two machines and look at the diagrams: label sizes and line routing are estimates. dP ships its typeface, so only code and characters that it does not have may look different (U19).
- [ ] **Before publishing:** open real diagrams, note what looks wrong in the lines, and decide whether line routing stage 2 is needed (CAN-06; the moment for it is the owner's real-diagram walk in [Wave 28](waves/wave-28-quality-for-1-0.md)).
- [ ] The "0 projects" screen seen once is understood or confirmed gone (U22). The demo's checklist rule that fails on purpose is decided (U23).
- [ ] **Starter checklists (REC-05).** Read every item of the three starter lists, _Starting a project_, _Importing a codebase_ and _Clear diagrams_ (33 distinct items), and each of the 16 rules as a first-time user: the wording is clear, each item does what it says, and a rule's "done" matches its text. Review the permission rule: a person with the `checklist` permission can change the checklist and others only read it, on a signed-in server and in a hub. Run the three lists on the demo and on one real project. Write the date and the result.
- [ ] **The general questions of the guided import (COD-17).** Read all 34 as a first-time user: 8 for people and systems, 12 for containers, 14 for the inside of a container. They stand word for word at the end of the [Wave 15 review](waves/wave-15-review.md#the-standing-questions-word-for-word), as they were when it was written; the current wording is in `src/import/interviewBank.ts`. For each: the question is clear, the reason below it helps, and the answers cover what a person would say. Write the date and what was changed.

## 7. Compatibility and upgrade

- [ ] (The compatibility fixtures and their test are [Wave 28a](waves/wave-28-quality-for-1-0.md); the release change adds the fixture folder for each released version.) A model made by 0.6.0 or later opens in 1.0.0 unchanged (the file-format promise in section 1). **Structurizr's own tools are run once on dP's files** (manual test plan section 30): the tools of that format changed in 2026, so test against the current viewer, not the old Lite, and read the format's end-of-life page first-hand before writing the result. The README says what the result was (it opens, or what does not), and if the tools are not at hand it says dP has not been tested with them. **The README's claim that Python 0.2 models open unchanged is retracted** in the release change, unless a 0.2 model is opened and checked.
- [ ] Every format change since 0.6.0 is either additive (unknown fields kept) or has a migration, and the migration is tested. [Proposal]
- [ ] Hubs, linked catalog copies, drafts and `architecture/import/` data from older versions open and behave.
- [ ] (Automated by `scripts/check-package.ts`, [Wave 28a](waves/wave-28-quality-for-1-0.md).) The package contains what it should and nothing else: `npm pack --dry-run`; `static/` and `demo/` included, `dist/` built by `prepare`, no `local/`, no test results, no reference books.

## 8. Documentation

- [ ] README: version line says 1.0.0; the text and every picture match what is built (no planned feature shown as working; pictures taken again with `npm run make-screenshots`), and someone who does not write code has read it from the top and could say what dP is for; the user guide lists every feature that is built; install steps are the ones tested in section 4.
- [ ] [CHANGELOG.md](CHANGELOG.md) has a `## [1.0.0] - Month - DD - YYYY` section in the PRO-11 format, written from what shipped (see the wave review files, `docs/waves/wave-NN-review.md`), with no planned or unreleased work. It says that comments now allow 6,000 characters and that an older dP cuts longer comments back to 4,000 the next time it saves the file (REC-01).
- [ ] [docs/README.md](README.md) index lists every file in `docs/`, including this checklist and `docs/determinism.md` (written by Wave 1).
- [ ] [decisions.md](decisions.md): every design choice made for 1.0.0 has a decision entry; the index and the "Decided, not built" table are current; no entry contradicts the shipped behaviour.
- [ ] [planned_features.md](planned_features.md): built items removed or marked built; what remains is "after 1.0.0" (data architecture, infrastructure, hosted accounts A6, parked waves).
- [ ] [manual-test-plan.md](manual-test-plan.md): every row for the final scope has a Result (pass, fail with a reason, or "not run" with a reason); section 27 ("Not built yet: do not test") is current.
- [ ] [product-vision.md](product-vision.md) status table says "built" for each feature, or says what is not.
- [ ] `.claude/CLAUDE.md` code map matches the source tree (new folders and files are listed).
- [ ] **[architecture.md](architecture.md) is brought up to date and matches the code at the release commit.** It is a hand-written overview and goes stale: it was last checked on 2026-11-20 (six unconfirmed items resolved), before any wave in [waves/README.md](waves/README.md) was built. Before the tag: (a) every folder, container, route module and `dp` command added since is in the diagrams and the text; (b) each remaining "(unconfirmed)" in its section 6 is checked against the source and either stated as fact with its file or removed; (c) the context diagram lists only outside systems that 1.0.0 really touches (the static export, contracts, attachments, local models, the new lenses); (d) its draft banner is changed to a date and "checked against commit <hash>", or the page is replaced by a real dP model of this repository (its question 1 for the owner); (e) the owner's open questions at its end are answered or dropped. [Proposal for the exact list; the owner asked on 2026-11-20 that this page be kept updated and checked at release.]
- [ ] **Position against alternatives is researched, written down and current.** The owner asked for this on 2026-11-20 (ideas entry E2). The research names other products, so it lives in the git-ignored `local/` folder (a note dated 2026-11-20 exists there: other modelling and diagramming tools, enterprise-architecture and UML-era tools, and C4 against other notations). Before the tag, in this order: (a) re-read the note's sources and update every statement older than 30 days, because the field moved in 2026 (standards, hosted services and open-source tools all changed); the pages that did not load on 2026-11-20 are read first-hand; (b) check each claim the README or in-app text makes about what dP is and is not (for example: files in your own git repository, no account needed, drafts, lenses, optional assistant, software architecture only, no real-time co-editing, no hosted service) against the note and the built features; (c) say where dP is not the right tool (enterprise-wide architecture, detailed class-level design, live cloud inventory, real-time multi-user editing) in the README in our own terms; (d) the decisions page of the product answers "C4 does not say why" (feature G) and the README says so; (e) **no other product is named or compared in any repository file, commit message or pull request** (the search in section 9 covers this). Result written next to the box. [Proposal for the exact steps.]
- [ ] `demo/README.md` still carries the demo model's credits (Apache-2.0 attribution, led by "our own model of a made-up bank"; keep it), and the Apache-2.0 licence text is shipped in `demo/`, with a note of which files stay under it. Someone who knows licensing checks both. _Fact:_ CLAUDE.md, Repo notes.
- [ ] **The owner deletes the planning files** in `docs/waves/` (the review files and the README; the parked waves 10 and 12 were deleted on 2026-11-20 and their designs moved to the ideas list; the wave files of built waves are deleted when each wave closes, and `questions.md` and `v1-scope-review.md` are already deleted) and the links to them are fixed. _Fact:_ waves/README.md, "How to use this folder". No agent deletes them.

## Decisions file: final pass before 1.0.0

The owner reviews these at the end, before 1.0.0 goes live.

- [ ] Review the table of answered questions and where each answer went (now in [decisions-history.md](decisions-history.md)).
- [ ] Review the checklist feature (REC-05) before 1.0.0 goes live: the starter lists (_Starting a project_, _Importing a codebase_ and _Clear diagrams_) and the 16 rules, as a first-time user would read them (see also section 6).
- [ ] Renumber every decision once, 1 to N per topic, before the first public release. This breaks the rule that a number is never reused, which is allowed once because nothing has been published. Put the table of old and new ids in the audit history ([decisions-history.md](decisions-history.md)) and update every reference (about 172 files cite ids today, code comments and tests included: `grep -rlE "\b(PRO|STK|MOD|CAN|DRF|SEC|REC|HUB|COD|RUN|WRK)-[0-9]{2}\b" src ui/src tests scripts docs .claude README.md demo`).
- [ ] Export [decisions.md](decisions.md) as a PDF with formatted tables and page numbers, and attach it to the release. It is not committed.
- [ ] No committed file cites an entry that lives only in a private file.
- [ ] No committed file names an approver or says who decided; git records who approved. Every decision was confirmed by a person.
- [ ] Every entry is short and to the point (the decision, the reason, only the notes that matter).
- [ ] The NBND check is done: nothing in decisions.md is only needed to develop dP (that belongs in `.claude/CLAUDE.md`, [CONTRIBUTING.md](CONTRIBUTING.md), [product-vision.md](product-vision.md) or [waves/README.md](waves/README.md)).
- [ ] Contradictions between entries, and assumptions an assistant made when it wrote one, are found and resolved.

## Needed before 1.0.0 (owner)

The owner's list, one line each, with where it is planned today.

- [ ] Planned features A3 and A7: A3 is [Wave 24](waves/wave-24-review.md) (remove a project from a hub), A7 is [Wave 23](waves/wave-23-review.md) (sealed credentials, with a backup bundle).
- [ ] Harness engineering and the testing and evaluation of BMO: [Wave 30](waves/wave-30-review.md).
- [ ] BMO gives more right answers than in December 2026: section 4, "BMO"; how is open (OQ-COD-5 in [open_questions.md](open_questions.md)).
- [x] BMO on by default (A2): [Wave 25](waves/wave-25-review.md).
- [ ] How dP compares with similar tools: the research step in section 8 (kept outside the repository).
- [ ] Overall UI improvement: [Wave 32](waves/wave-32-review.md) is built (32a: the layout limits in one file and a development tuning panel; 32b: the polish pass and a light theme). [Wave 38](waves/wave-38-review.md), the rest of the revamp, is built too (38a: the canvas; 38b: the pages; 38c: the look). The accessibility audit (Wave 28b) comes after it.
- [ ] The real-run gate of [Wave 1](waves/wave-01-review.md) comes first, then Wave 30's evaluation.
- [x] Metrics such as instability: [Wave 7](waves/wave-07-review.md) computes coupling, instability and cycles from the model, with a Metrics page and a tab of figures from the code scan; LCOM only with a parser dependency, not in 1.0.0; reading in a metrics report is after 1.0.0.
- [x] Qualities that diagrams do not show, such as extensibility: [Wave 9](waves/wave-09-review.md) has the characteristics table with needed and current stars, Extensibility as a rated quality in new projects, and vitality as five separate figures, not a row and not one number.
- [x] Using an LLM subscription so data moves between BMO and a chat or local app more easily, and a `command` backend for a person's own agent (A4): [Wave 25](waves/wave-25-review.md).
- [ ] Talk through dP's own system with BMO until you're satisfied ([Wave 20](waves/wave-20-review.md), built): every planned round of dP's own model is answered, skipped or marked enough.
- [ ] System design review, by hand or by an LLM: [Wave 31](waves/wave-31-review.md) (by hand, built) and [Wave 11](waves/wave-11-review.md) (adds BMO, built).
- [ ] System Testing as basic testing, on by default: built in Wave 29 (RUN-06).
- [ ] A diagram that leaves dP can be read without dP, and dP checks or asks about the common diagramming problems of the C4 model (Wave 37, built): the title and the key of a downloaded picture (PRO-25, MOD-15), the preset "C4 basics" (MOD-20) and the starter list _Clear diagrams_ (REC-05).
- [x] Broken connections and structural bottleneck candidates: findings of [Wave 6](waves/wave-06-review.md); a bottleneck candidate is marked as a suggested risk, not a proven bug.
- [x] Checks of the model that a team chooses: [Wave 8](waves/wave-08-review.md) has one table of rules, six presets (C4 basics is on by default) and detectors for known anti-patterns. They read the model only.
- [ ] Look once more at the checklist's items and its checks (REC-05), and at whether C4 basics stays on by default (MOD-20), with what teams said since 0.11.0.
- [x] Roles and permissions, set in a simple UI: [Wave 26](waves/wave-26-review.md) (the People and permissions page; roles defined per project).
- [x] A project's own git history, pushed to its own repository (feature J): [Wave 17](waves/wave-17-review.md) (17a commit, 17b a repository per project, 17c push).
- [ ] Look into making dP AAIF friendly (the Agentic AI Foundation, under the Linux Foundation) before publishing 1.0.0: what that would mean for dP (for example its open standards, such as MCP and AGENTS.md), and what, if anything, goes into 1.0.0. Not planned in any wave.
  - Conformance testing
  - Agent provenance
  - Prompt injection defence (for 1.0.0)
  - Multi-agent: after 1.0.0; needs looking into further
- [ ] The owner reviews the [AGENTS.md template](agents-template/AGENTS.md), for a coding agent that works in another project with dP. Not planned in any wave. Read the whole file, try each use case with an agent on a project other than this one, and write the date and the result:
  - The three jobs with dP's tools (`dp mcp`): build a draft's plan, keep to the design, propose a change
  - Without the tools: read the architecture and the accepted decisions before a code change (`dp find`, `dp context`, `dp metrics`, `dp contracts`)
  - Check after a code change (`dp check`, `dp contracts --fail-on breaking`)
  - Propose a model change as a draft (`dp import`), never by editing `architecture/`
  - Answer a BMO handoff prompt: cite only the prompt, name the gaps, write only `result.json`
  - Run BMO from the command line, asking first when it would send content or run a program
  - Limits: the commands an agent runs only when asked, and roles with a "Cannot see" list
  - Decide: where the file lives and whether the package ships it, who updates the version in its install line at each release, and whether this repository gets an `AGENTS.md` of its own
- [ ] Get dP listed on the C4 model site's tooling page (<https://c4model.com/tooling>): write to hello@architectis.je, the address that page gives (subject "[C4 model] Open source tooling"). Listing an open-source tool is free; send its name, a short description, a link to the source code and, if wanted, a website (the page as read on 2026-12-27). Not planned in any wave.
- [ ] MCP resources and prompts (`dp mcp` has tools only, built in [Wave 36](waves/wave-36-review.md)): the owner reviews whether dP's MCP server should also offer resources (documents a person or app attaches) or prompts (ready-made requests a person picks), and what each would be for.

## 9. Repository and legal

- [ ] `LICENSE` is MIT and the `package.json` license field agrees; third-party licences of bundled code (UI build, demo model) are compatible and credited. For the page this is `static/assets/licences.txt` (also under **Help**, **Licences**): `npm run licences` in a clean clone changes nothing, and a build stops when a package is missing in it. [Proposal: the same listing over the packages of the server, which npm installs with their own licence files.]
- [ ] **Before publishing:** have someone who knows licensing check the demo's Apache-2.0 handling: the licence file `demo/LICENSE-APACHE-2.0`, which demo files derive from the example, and whether the source example has a NOTICE text to repeat.
- [ ] No reference book (PDF) and no superseded plan is committed. _Fact:_ CLAUDE.md, Working rules.
- [ ] No other product is named or compared in repository files, commit messages or pull requests (search the repository before the tag). _Fact:_ CLAUDE.md, Working rules.
- [ ] The pull-request template and the issue templates in `.github/` are current; the code of conduct and contribution steps match how 1.0.0 is actually run.
- [ ] `git status` is clean; local `main` equals `origin/main`; no stray branches that hold unmerged work; no uncommitted edits from another session. _Fact:_ CONTRIBUTING.md, "More than one session in one checkout".

## 10. The release itself

_Fact:_ every step follows [Making a release](CONTRIBUTING.md#making-a-release) in CONTRIBUTING.md. **Nothing is pushed, merged or tagged until the owner says go.**

- [ ] The owner has said go, in this session, for 1.0.0.
- [ ] Branch `release/1.0.0` from `main`; one small commit with `npm version 1.0.0 --no-git-tag-version`, the README version line and the changelog section. Nothing else in it.
- [ ] `npm run ci` passes on that branch; GitLab pipeline passes (section 3).
- [ ] Manual test plan walked for the final scope and the demo tour (section 4); results written.
- [ ] Pull request opened with the changelog section as its body; the owner reviews and merges with a merge commit.
- [ ] Tag `v1.0.0` on `main` (annotated), pushed once. A tag is never moved or re-made.
- [ ] GitHub release `1.0.0` with the changelog section word for word (not generated notes); a normal release, no pre-release flag.
- [ ] Install check from the tag in an empty folder (section 4), result written in the release's review file.
- [ ] Close: delete the release branch, mark the waves done in `docs/waves/README.md` (or the owner has removed that folder), and note what the first fix release (1.0.1) should look at.

---

## What I could not confirm from the files

- Whether the GitHub repository has branch protection, and whether the README badges, repository description and topics are set. These live on GitHub, not in the files.
- SEC-07 (always-encrypted credentials) is built: A7, [Wave 23](waves/wave-23-review.md) (0.6.1).
- Which of section 4's checks truly block 1.0.0. I marked two as blocking (install from the tag, one real run per BMO backend) because the README and CONTRIBUTING promise them and nothing has ever run them; that is a judgement, and the owner may relax it.
