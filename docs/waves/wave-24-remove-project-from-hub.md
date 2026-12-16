# Wave 24: Remove a project from a hub

|                 |                                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned, from planned_features A3: remove from the hub, plus an optional, separately confirmed step that also deletes the files; and, in the same dialog area, a new project can start as a copy of another. Ready after Wave 26 |
| **Branch**      | `feat/w24-remove-project`, from `main`                                                                                                                                                                                           |
| **Size**        | M                                                                                                                                                                                                                                |
| **Release**     | 0.7.0 (with Waves 26 and 21a; run after Wave 26)                                                                                                                                                                                 |
| **Depends on**  | [Wave 26](wave-26-permissions-and-roles.md) (the hub permission `hub.admin`, the project's own role definitions and the users file's assignments). Wave 17b later adds the "its own history" checks to the delete step           |
| **Owner items** | A new hub includes the demo project (HUB-05) and a person must be able to remove it, or any project, without editing a file by hand. [../planned_features.md](../planned_features.md) A3. Edits HUB-05 and HUB-01                |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A person with the hub permission `hub.admin` can remove a project from a hub in the UI: first "Remove from this hub" (unlisting, reversible), and, as a separate confirmation that names the folder, "also delete the files". The shared catalog and any unknown project cannot be removed. A removed demo can be added again from the new-project dialog. The same dialog also gets **"Start from a copy of project X"**, so a new project can begin from an existing model.

## What exists today [Fact; anchors from planned_features A3, re-anchor first]

- `initHub` adds the demo project to a new hub (`src/server/hub.ts`, near lines 172 to 193). A single-project `dp serve` starts empty unless `--demo` is given (`src/cli.ts`, HUB-01).
- No `Hub` method, route, button or command removes a project. HUB-05 says it "can be removed by hand from `hub.json`".
- `Hub.addProject` and `POST /api/hub/projects` add one; the new-project dialog offers "Demo bank" as a template.
- The hub keeps one app per project (`apps` in `src/server/hub.ts`), each with a System Testing session that must be closed.
- A project's roles are its own (Wave 26): the role definitions and hiding rules are files in the project's `architecture/` folder; who holds which role stays in the users file (`.dp/users.json`, a `projects` part per project). BMO settings have a per-project `projects` part in `.dp/bmo.json`.
- `folderProblem` in `src/server/hub.ts` (near line 96) checks a project folder; `hub.json` lets a hand-written path point outside the hub, for example at a code repository's root where dp keeps `architecture/`.

## Design

1. **`Hub.removeProject(id, {deleteFolder})`.** Refuse the shared catalog and an unknown id. Close the project's app and System Testing session, drop its sync keys, rewrite `hub.json` (`writeHubFile`).
2. **`DELETE /api/hub/projects/:id`**, needs the hub permission `hub.admin`, with a `ROUTE_RULES` entry in `src/server/auth.ts`. Add-a-project is the same permission.
3. **A Remove action on the home-page project cards**, with two confirmations ("Remove from this hub", then separately "also delete the files", which names the folder), using the `confirmDialog` pattern in `ui/src/pages/HomePage.tsx`.
4. **What "also delete the files" may delete.** `hub.json` records, per project, whether dp created the folder (a **"made by dp" flag**, set for a project made by the new-project dialog or the demo template inside the hub, never for an adopted folder or a hand-written entry).
   - **Made by dp, inside the hub:** the whole project folder may go.
   - **Anything else** (an adopted folder, a folder outside the hub, a code repository that holds `architecture/`): only `architecture/` and `.dp/`, and a `.git` folder that dp itself created for the project (Wave 17b records that in the same place). Nothing else is touched and the folder itself stays.
   - Never follow a symlink; the folder must contain `architecture/`; a path outside the allowed folder is refused, not guessed.
   - **The dialog lists every path that will go**, with the flag's effect stated plainly ("dp created this folder: all of it goes" or "this folder was not made by dp: only these three paths go").
   - When Wave 17b gives a project its own history, the dialog also says so and refuses to delete files while that history has commits not pushed to its remote (a read-only git check, as `src/core/git.ts` does elsewhere).
5. **Roles after a removal.** The role definitions live in the project's folder, so they go with its files (or stay if the files are kept) and re-adding the project restores them. The assignments in the users file are left as they are: harmless, stale, and picked up again if the project is re-added with the same id. A pulled role file still needs acceptance (Wave 26).
6. **Start from a copy of project X.** The new-project dialog offers it next to "Demo bank" and the start choices of Wave 15. It copies the model (workspace file, sidecar, decisions) into a new project folder made by dp. It does **not** copy git history, comments, drafts, `.dp/`, the checklist answers or the import review. The person needs `open` on X and `hub.admin` for the hub. The copy is read through the same read functions as the routes; it is **refused when project X hides anything from the person's role** (a partial copy would silently differ), until Wave 19's filter exists it is refused whenever the person's role in X has a non-empty "Cannot see" list. The new project starts with the starter roles; the person who creates it holds `people.manage` there.
7. **A console line for a removal.** The server writes one line to standard error: who, which project, files kept or deleted. Nothing is stored; a per-hub audit file is a planned feature.

## Determinism

Computed: the guards are fixed rules and the result is listed before it happens. Nothing here is BMO's.

## Decided

- Unlist, plus an optional, separately confirmed delete of the files.
- Assignments in the users file are left after a removal; definitions travel with the project.
- A removal is logged as one line on standard error only.

## Stop and ask if

- A project's folder is outside the hub and not the exact folder in `hub.json` (the delete step must refuse, not guess).
- A project has no "made by dp" flag and the person asks for the whole folder to go. Offer only the limited delete.
- A single-project server should also offer the demo from its home page (that is a different change).

## Steps and agents

| Step | Agent                                               | Work                                                                            |
| ---- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| 1    | Explore · Haiku                                     | Re-anchor `hub.ts`, `auth.ts`, `HomePage.tsx`; list tests that touch `hub.json` |
| 2    | general-purpose · Opus                              | `Hub.removeProject` and the file-deletion guards (data-loss logic)              |
| 3    | general-purpose · Sonnet                            | The route, `ROUTE_RULES`, the UI action and dialogs, "Start from a copy"; docs  |
| 4    | general-purpose · Sonnet (a different agent from 3) | Tests; one agent builds the UI and runs browser tests                           |
| 5    | the wave agent                                      | `/code-review` (high) and `/security-review`; fix findings                      |

## Required in this wave

- The `ROUTE_RULES` entry: `hub.admin`; a person without it is refused.
- Works in a hub with per-project permissions and refuses with `--read-only` (only `open` and `bmo.run` are held).
- `hub.json` gains the "made by dp" flag; an older `hub.json` without it is read as "not made by dp" (the safe side).
- Deleting files never follows a symlink and never leaves the allowed folder.
- New UI can be reached with the keyboard.

## Tests

- Remove (files kept); remove with files deleted for a project made by dp (the whole folder goes); for an adopted or outside folder only `architecture/`, `.dp/` and a dp-made `.git` go and the folder stays; the dialog lists every path; the catalog refused; an unknown id; a symlink not followed; a folder with no `architecture/` kept; a code repository that holds `architecture/` keeps its code.
- A person without `hub.admin` is refused; `--read-only` refuses.
- Copy of a project: copies the model, not the history, comments, drafts, `.dp/`, checklist answers or import review; refused when X hides anything from the person; the new project gets the starter roles.
- Re-adding a removed project with its files kept restores its role definitions and its assignments.
- After removing the demo, the new-project dialog adds it again.
- The removed project's testing session is closed (no listener left).
- Browser: remove from a project card, both confirmations, the card disappears.

## Docs

- **Decision entries:** edit HUB-05 (remove from a hub, what delete may delete) and HUB-01 (start from a copy of a project); state the current rule only. **README**, **CLAUDE.md** code map (`hub.ts`), **manual-test-plan**, **planned_features.md** A3: mark built.

## Out of scope

- Removing the shared catalog.
- Deleting a project from a single-project server.
- Moving or renaming a project.
- A per-hub audit log (a planned feature).

## Start prompt

```
Run Wave 24 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-24-remove-project-from-hub.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
