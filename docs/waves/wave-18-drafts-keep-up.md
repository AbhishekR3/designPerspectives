# Wave 18: Drafts that keep up with main

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned: rebase and merge editor, and undo that restores the draft; the code comparison stays later. Ready to run                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Branch**      | `feat/w18-drafts-keep-up`, from `main`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Size**        | M–L. Split point: 18a is rebase and the merge editor (steps 2 to 4); 18b is undo that restores the draft (step 5)                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Release**     | 0.12.0 (with Waves 9, 11, 17, 19)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Depends on**  | [Wave 26](wave-26-permissions-and-roles.md) (the permissions `draft.edit` and `draft.edit.any` exist). **Run before [Wave 17](wave-17-project-history.md)** (project history: Commit, a repository per project, push), which adds a commit-on-apply hook to the same `Drafts.apply` and an undo notice that describes what 18b makes undo do. Leave `Drafts.apply` with one clearly named place after a successful apply where a later step can run (for example a list of after-apply callbacks), so Wave 17 adds its hook there and does not edit the merge itself |
| **Owner items** | Feature C of [../product-vision.md](../product-vision.md): architecture change proposals. [../planned_features.md](../planned_features.md) B3 (rebase and undo)                                                                                                                                                                                                                                                                                                                                                                                                      |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

With several accounts proposing changes in drafts, main moves while a draft is open. Today a conflict shows up only at apply time, and nothing can resolve it. After this wave a draft can be brought up to the current main, conflicts are resolved one object at a time in the UI, and undoing an apply brings the draft back.

## What exists today [Fact]

- **Drafts** are folders `architecture/drafts/<id>/` with their own two files, `draft.json` and `base/`, a copy of main when the draft was made (DRF-01). The change list compares the draft with its base ("Since it started") or with main now ("Against main now"), and shows "main +N" (DRF-03).
- **Apply is a three-way merge** (`src/core/merge.ts`): base, main now, the draft, object by object (units from `modelUnits.ts`). A change on one side wins; the same on both is kept; different changes to the same object are a conflict and nothing is applied (`Drafts.apply`, `src/core/drafts.ts:336`; `planApply`). Reference checks follow the merge (an element inside a removed element, a line to a removed element, a flow step over a removed line).
- **A partial apply of an import draft already rebases what it keeps** (`hold.rebased`, COD-08). The general rebase is not built.
- **Apply is one undo step on main** (`Project.undo`, `src/core/project.ts:184`), and **deletes the draft**. Undo restores the model only: not the draft, and not the code files the apply wrote (DRF-02: code first, then model, with rollback).
- **UI:** `ui/src/drafts/` (`DraftList.tsx`, `ChangeList.tsx`, `ApplyDialog.tsx`). The apply dialog lists conflicts as text.
- **Permissions.** Editing a draft needs `draft.edit` for a person's own drafts and `draft.edit.any` for any draft; discarding needs `draft.discard` (own) or `draft.discard.any`; applying needs `draft.apply`. Which role holds them is the project's choice; the starter roles carry today's bundles.

## Design [Proposal]

1. **Rebase** (`Drafts.rebase(id, resolutions?)`). Run the same three-way merge with the draft's base, main now and the draft. The result becomes the draft's new content and main-now becomes its new `base/`. The change list afterwards shows only the draft's own changes against the new main.
   - With no conflicts it is one step, and one undo step for that draft (the draft keeps its own undo stack, as now).
   - With conflicts nothing changes until each is resolved.
2. **Merge editor.** A dialog listing each conflict by object: what main changed, what the draft changed, and a choice: **keep the draft's version**, **take main's version** or **keep both where possible** (for list-like fields such as tags and notes, shown only where the merge can do it without guessing). Positions and layout never conflict (DRF-01).
   - After every choice dp re-runs the merge; the dialog shows what is left. A resolution is never guessed.
   - The choices are applied in one rebase.
3. **Rebase before apply is offered, not forced.** The apply dialog, when it finds conflicts, offers "Rebase this draft first".
4. **Who.** Rebase is an edit of the draft, so it needs `draft.edit` on the person's own drafts and `draft.edit.any` on others'; there is no new permission. Read-only mode (`open` and `bmo.run` only) and a draft the person may not edit: refused.
5. **Undo restores the draft.** Before an apply, dp keeps a recovery copy of the draft folder, and the pre-apply contents of any code file the apply is about to write, under `.dp/trash/apply-<n>/` (outside git).
   - Undoing that apply restores the model, brings the draft back, and restores a code file **only if it still holds what the apply wrote**; if someone changed it since, dp leaves it and says which file.
   - Redo applies again and removes the recovery copy again.
   - Comment threads follow their object: when an apply deletes the threads about objects the draft removed (the apply dialog offers this, ticked by default), the recovery copy holds those threads too, so undo brings them back with the draft and the model.
   - The recovery copy is dropped after a limit (the last 5 applies) and on `dp` start if older than 30 days.
6. **Optional 18c, only if 18a leaves room:** compare a draft's planned code edits with the code as it was when the draft started. Today they are compared with the code folder as it is now, so a file changed since the draft began shows as a conflict. It is not needed for 1.0.0.

## Determinism

| Output                                          | Class    |
| ----------------------------------------------- | -------- |
| The merge, the conflict list, the rebased draft | computed |
| Nothing here uses BMO                           | —        |

## Stop and ask if

- A resolution would need dp to combine two different edits of one field (for example two different descriptions). dp offers a choice, never a blend.
- The recovery copy would have to hold secrets: code files may contain them. Check `.dp/` is mode 0700 and git-ignored before storing any.
- Rebase would have to change a draft's base for an import draft whose review data refers to the old base (`lastImport`, `review.ts`).

## Steps and agents

| #   | Step                                        | Agent · model            | Files                                                                                                                       | Done when                                                                   |
| --- | ------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1   | Re-anchor                                   | Explore · Haiku          | The files in "What exists today"                                                                                            | Anchors confirmed or corrected                                              |
| 2   | Rebase and resolutions in the core          | general-purpose · Opus   | `src/core/drafts.ts`, `merge.ts` (resolutions), `project.ts`                                                                | Rebase is atomic; no half-written folder; conflicts never written           |
| 3   | Routes and permission                       | general-purpose · Sonnet | `src/server/routes/drafts.ts`, `src/server/auth.ts`, `src/shared/types.ts`                                                  | `ROUTE_RULES` entries; own-draft scope as above                             |
| 4   | Merge editor and the apply dialog offer     | general-purpose · Sonnet | `ui/src/drafts/` (a `MergeEditor.tsx`, `ApplyDialog.tsx`, `DraftList.tsx`)                                                  | Each conflict resolvable by keyboard; "main +N" returns to 0 after a rebase |
| 5   | Undo that restores the draft and code files | general-purpose · Opus   | `src/core/drafts.ts` (apply), `project.ts`, a recovery store                                                                | A changed code file is left alone and named; limits hold                    |
| 6   | Tests (not the authors of 2 to 5)           | general-purpose · Sonnet | `tests/unit/drafts-rebase*.test.ts`, `tests/browser/merge-editor.spec.ts`                                                   | As listed below                                                             |
| 7   | Docs                                        | general-purpose · Haiku  | `docs/planned-change.md`, decisions.md, the review file (notes for the release entry, not the CHANGELOG), CLAUDE.md, README | The limits list in planned-change.md shrinks                                |
| 8   | Review                                      | main session             | —                                                                                                                           | `/code-review` (high) and `/security-review` findings fixed                 |

## Required in this wave

- **Routes.** `ROUTE_RULES` for rebase and for the resolution routes, using the draft permissions above.
- **Hub and read-only.** Per-project permissions; read-only refuses.
- **Model data.** No new model data. The draft's base changes; diff and merge keep working on it.
- **Security model.** The recovery store: outside git, mode 0700, confined paths, dropped on a limit.
- **Static export.** Not affected.

## Tests

- Rebase with no conflict gives a draft whose changes against main equal its old changes.
- Each conflict kind in `merge.ts` (both changed, element removed under a change, line to a removed element, flow step over a removed line) can be resolved each way, and a wrong choice is rejected.
- A failed rebase leaves the draft byte-identical.
- An import draft rebased keeps its accepted and held items.
- Undo of an apply restores the draft and the model; a code file changed after the apply is left and named.
- The recovery limits (5 applies, 30 days).
- A person with `draft.edit` but not `draft.edit.any` cannot rebase another person's draft; with `draft.edit.any` they can.
- Undo of an apply also restores the comment threads the apply deleted.
- Browser: create a conflict by editing main and a draft, resolve it in the editor, apply.

## Docs

- **Decision entry:** edit the drafts entry (DRF) to state rebase, the merge editor, the recovery copy for undo and its limits.
- **`docs/planned-change.md`:** update "what it cannot do yet".
- **The review file** (not the CHANGELOG, which the release change writes), **CLAUDE.md** (`MergeEditor.tsx`), **README**.
- **planned_features.md:** mark the rebase and undo rows built; keep the code comparison.

## Out of scope

- Two people editing one draft at once, and real-time collaboration (a planned feature in [../planned_features.md](../planned_features.md), no release).
- Comparing planned code edits with the code at the draft's start.

## Start prompt

```
Run Wave 18 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-18-drafts-keep-up.md, and follow them: branch from main as the header says,
run the steps with the agents and models in the table, brief each subagent with files and
line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
