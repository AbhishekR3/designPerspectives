# Wave 17: Project history: commits, a repository per project, push

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned. The design is settled (DRF-05, DRF-06, DRF-07, SEC-06); details marked [Proposal] are the wave agent's. Ready to run after Waves 18 and 26                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Branch**      | One branch per part, each from `main` after the previous part is merged: `feat/w17a-commit`, `feat/w17b-own-repository`, `feat/w17c-push`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Size**        | L in three parts: 17a M (commit), 17b M (a repository per project), 17c M (push and its credential)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Release**     | 0.12.0 (with Waves 9, 11, 18, 19). Run 17a, then 17b, then 17c                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Depends on**  | [Wave 18](wave-18-drafts-keep-up.md) first: both change `Drafts.apply` (`src/core/drafts.ts`); 18b changed what undo of an apply does, which 17a's undo notice describes: it brings back the model, the draft, the code files that nobody changed since and the deleted comments. 17a's commit on apply goes into `Drafts.afterApply`, which gets one `ApplyRecord` (`src/core/drafts.ts`). [Wave 26](wave-26-review.md): the permissions `commit` and `push` are added to its engine. [Wave 23](wave-23-review.md): 17c keeps a git-hosting token sealed and uses its Test connection shape. [Wave 24](wave-24-review.md): its "made by dp" record in `hub.json` is where 17b notes a repository dp created |
| **Owner items** | Feature I of [../product-vision.md](../product-vision.md): "git-style commits for software architecture"; each project's history kept apart and pushed to its own repository (DRF-07)                                                                                                                                                                                                                                                                                                                                                                                                    |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A person turns an architecture change into a git commit from inside dp, with a message that says what changed. A project can be its own git repository, apart from the code it describes and from the repository dp runs in, with its code folder set separately. A person with the right permission pushes that history to the project's remote on request. dp never force-pushes, never rewrites history and never pulls: pulling stays a git command.

## What exists today [Fact; re-anchor first]

- **dp only reads git** (DRF-05). `src/core/git.ts` has the readers (`findRepo`, `resolveRef`, `GitModels`, `logFor`, `uncommitted`, `gitUserName`). `findRepo` runs `git rev-parse --show-prefix` in `architecture/`, so a project's history is that of whatever repository its folder sits in (often a code repository, or none).
- **History** (`src/core/history.ts`) lists, per project, the commits that touched its model folder and merges several projects' logs; `uncommitted(project, models)` summarises what is not committed. Per-project repositories would already read correctly.
- **The one place dp writes git today:** the demo's made-up history runs `git init` in a new demo folder when it is not already in a repository (`src/demo/demoHistory.ts:79`); a new hub does this for its demo project (`src/server/hub.ts`, `initHub`).
- **A draft is the branch, apply is the merge** (DRF-01). `Drafts.apply` writes code files first and the model second, with rollback (DRF-02), and is one undo step on main.
- **Hub:** `hub.json` lists projects as `{id, path, name}` (`src/server/hub.ts:59-65`); each project's code folder is its own folder (`codeRoot: null`); there is no per-project code folder setting. A single project takes `--code-root`.
- **`dp init`** creates an empty model (`src/cli.ts:103`).
- **Credentials** are hub-level, sealed by Wave 23, and LLM keys are their only use in 1.0.0 before this wave.
- **The server reaches the network** only for the cases listed in CONTRIBUTING's security model (LLM providers after the removal of linked work).

## Design [settled; details marked Proposal]

### 17a. Commit

1. **A write module apart from the readers**: `src/core/gitCommit.ts` (new). `git.ts` stays read-only.
2. **What is committed:** only paths under the project's `architecture/` folder, as `git commit -m <message> -- <paths>` through `execFile` with an argument list (no shell), so other staged files are left alone. Never `.dp/`, never code files, never `git add -A`.
3. **Never:** push (until 17c), amend, `--no-verify`, a branch switch, reset, stash, rebase. The repository's own hooks run; a failing hook is reported as the reason and nothing is retried.
4. **Refusals, each with a plain reason:** no repository; a merge, rebase or cherry-pick in progress; nothing to commit; git or its identity (`user.name`, `user.email`) missing; the folder outside the repository's work tree; read-only mode; a git version shown.
5. **The message template** (conventional style, byte-stable for the same input):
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
   - `<project>` is the hub project id, or the folder name of a single project. The first line is cut to 72 characters; control characters are removed from every field.
   - Change lines come from the same change list as `dp diff`, ordered by kind then name; after 50 lines, one line "... and N more" [Proposal].
   - An empty description drops the `Why:` line. `Applied-by:` appears only with sign-in on.
   - [Proposal] A manual commit (no draft) uses the text the person types as the title, drops `Draft:` and `Applied-by:`, and adds `Committed-by: <person>` with sign-in on.
   - The suggested message is shown and can be edited before a manual commit.
6. **Commit when a draft is applied:** a setting, **off by default**, in `.dp/commit.json` (outside git, readable only by the account that runs dp; per machine). When on, after a successful apply (a step in `Drafts.afterApply`) dp commits the files the apply wrote under `architecture/` (`ApplyRecord.files`). A refused commit never undoes the apply: the refusal is shown and the change stays uncommitted.
7. **Commit button** on the History page, next to the "not committed yet" summary: the summary, the suggested message, Commit.
8. **CLI:** `dp commit [-m MESSAGE] [PATH]` (the same refusals) and `dp commit --on-apply on|off`.
9. **Permission `commit`** (Wave 26's engine): commit, and change the setting. Presets: Architect holds it; Engineer and Viewer do not.
10. **Undo** after a committed apply changes the working files (model, draft, code files, comments) and leaves the commit alone; the UI says so ("this change is committed; undo makes a new uncommitted change").
11. **Catalog copies** are never committed by dp (HUB-07); the catalog's history is that of the folder it sits in.

### 17b. A repository per project

1. **Opt-in at creation:** "Give this project its own history" in the New project dialog (hub) and `dp init --own-history [PATH]`. dp runs `git init` in the project folder (`-c init.defaultBranch=main`, as the demo does) and writes a `.gitignore` holding `.dp/`. Refused, with the reason, when the folder is already inside a repository; the dialog says which one.
2. **The record:** a repository dp made is noted in `hub.json` with the same "made by dp" record Wave 24 uses, so removing the project's files may remove that `.git` and nothing else of git (Wave 24's guard).
3. **A per-project code folder in a hub:** `codeRoot` in a project's `hub.json` entry, set in the New project dialog and in the project's settings (permission `hub.admin`). The same folder checks as `--code-root`: it exists, is a folder, symlinks resolved, never inside `.dp/`, never the hub folder itself. Code reads, the scan, backtracking and code at a git version use it; a missing folder is reported, not guessed.
4. **What changes for people** (said in the docs): model and code no longer share commits. `dp diff --base` in a code repository's CI and "plan progress against a branch" need both repositories checked out. A project that stays inside its code repository keeps working as today (history read from that repository, commits made into it).
5. Nothing in `git.ts` changes: History already reads a project's own repository.

### 17c. Push

1. **A remote per project:** git's own `remote` setting (`origin`), written by dp with an argument list, from a Remote field on the History page or `dp push --set-remote URL`. Accepted URLs: `https://`, `ssh://` and `user@host:path`; refused: `ext::`, `file::`, a local path, anything starting with `-` [Proposal: the list].
2. **Push on request only:** a Push button on the History page and `dp push [PATH]`. dp runs `git push <remote> <current branch>` with no force option of any kind. When git refuses because the remote has commits the project lacks, dp says "The remote has commits this project does not have. Pull first (git pull in the project folder), then push again." dp never fetches, merges or pulls.
3. **History shows the state:** no remote; up to date; N commits not pushed; last push time.
4. **Permission `push`**: push and set the remote. Presets: Architect holds it.
5. **The credential, in this order:**
   - git's own credential helper or the person's SSH keys (dp passes nothing);
   - if that is refused and a sealed token is stored for this remote's host, one retry with the token.
   - The token goes to git through the environment (an askpass helper that reads it from an environment variable), never in arguments, never in the repository's config, never in a log. Prompts are off (`GIT_TERMINAL_PROMPT=0`, SSH in batch mode), so a missing credential fails at once instead of waiting [Training for the git variable names; check them in step 1].
6. **Test connection:** `git ls-remote <remote>` (read-only, free). Results: "works", "refused", "can't reach", "locked" (the sealed token cannot be opened); "last tested" is kept with the credential. On the Credentials page and `dp credentials test NAME` (permission `credentials`, Wave 23's shape) and on the History page for the project's remote (permission `push`). A value is never shown or logged.
7. **The security model gains git hosting** as a network case: push and `ls-remote` to the remote a person set, on request only.

## Determinism

| Output                                               | Class    |
| ---------------------------------------------------- | -------- |
| The message, the paths, the refusals, the push state | computed |
| Nothing here uses BMO                                | —        |

## Questions, options and answers

None open. Settled in DRF-05, DRF-06 and DRF-07: commit with the conventional template above; commit on apply off by default; the project folder as its own repository, opt-in at creation, with a per-project code folder in a hub; push on request with the `push` permission, never force, "pull first" when the remote is ahead; git's own credential first and a sealed token as the fallback; Test connection with `git ls-remote`.

## Stop and ask if

- A commit would need a path outside the project's `architecture/` folder.
- A push would need any force option, a history rewrite, or a pull or merge by dp.
- A signed-in person's identity should become the git author (it needs a way to prove it; today it is a trailer only).
- A token could reach a command line, a config file or a log on some platform.

## Steps and agents

| #   | Step                                                                                                            | Agent · model            | Files                                                                                                                                                                                              | Done when                                                                     |
| --- | --------------------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | Re-anchor (each part)                                                                                           | Explore · Haiku          | `git.ts`, `history.ts`, `drafts.ts` (`afterApply`, `ApplyRecord`, from Wave 18), `hub.ts`, `cli.ts`, `credentials.ts`, `ui/src/pages/HistoryPage.tsx`, `routes/hub.ts`; git's askpass and prompt variables | Anchors confirmed or corrected                                                |
| 2   | 17a: `gitCommit.ts`, refusals, the message builder, the setting, the apply hook, routes, `dp commit`            | general-purpose · Opus   | `src/core/gitCommit.ts` (new), `history.ts`, `cliReports.ts`, `drafts.ts`, a `src/server/routes/commit.ts`, `auth.ts`, `cli.ts`                                                                    | No shell; paths confined; every refusal tested in a real temporary repository |
| 3   | 17a UI: Commit button, setting, undo notice                                                                     | general-purpose · Sonnet | `HistoryPage.tsx`, settings, `ApplyDialog.tsx`                                                                                                                                                     | Keyboard reachable; refusals in words                                         |
| 4   | 17b: `git init` on request, `.gitignore`, the "made by dp" record, per-project `codeRoot` with folder checks    | general-purpose · Opus   | `src/core/project.ts`, `hub.ts`, `routes/hub.ts`, `cli.ts`, the New project dialog                                                                                                                 | A project with its own history reads, commits and shows History               |
| 5   | 17c: remote, push, credential order, askpass helper, `ls-remote` test, `dp push`, `dp credentials test` for git | general-purpose · Opus   | `gitCommit.ts` (or a `gitPush.ts`), `credentials.ts`, routes, `cli.ts`, `HistoryPage.tsx`                                                                                                          | A push never forces; a token never appears in arguments or config             |
| 6   | Tests (not the authors of 2 to 5)                                                                               | general-purpose · Sonnet | `tests/unit/git-commit*.test.ts`, `git-push*.test.ts`, `cli-commit.test.ts`, `tests/browser/history-commit.spec.ts`                                                                                | As listed below                                                               |
| 7   | Docs                                                                                                            | general-purpose · Sonnet | as in Docs                                                                                                                                                                                         | All docs updated                                                              |
| 8   | Review                                                                                                          | the wave agent           | —                                                                                                                                                                                                  | `/code-review` (high) and `/security-review` findings fixed or named          |

## Required in this wave

- Each new non-GET route has a `ROUTE_RULES` entry (`commit`, `push`, `hub.admin` for the code folder, `credentials` for the credential test).
- Works in a hub and in a single project; read-only refuses every write.
- Model data: none added (the commit setting is per machine, outside git).
- The public-surface snapshot gains `dp commit`, `dp push`, `dp init --own-history`, `dp credentials test`, the routes and permissions; the review file says why.
- Static export: not affected.
- The demo: the demo project already has its own made-up history; the tour gains a stop for Commit (push needs a remote, so the tour shows the History state and says how to set one).

## Tests

- **17a.** In a temporary repository: a commit holds only `architecture/` paths even when another file is staged; refusals (no repository, nothing to commit, merge in progress, missing identity, read-only, a git version, a person without `commit`); a hostile draft title (newlines, `--flags`, very long) gives a safe, cut message; a failing hook is reported and an apply stands; the message is byte-identical for the same input and matches the template; commit on apply is off by default, and on gives one commit per apply; `dp commit` matches the route.
- **17b.** `dp init --own-history` makes a repository with `.dp/` ignored; refused inside an existing repository; the "made by dp" record is written; a per-project `codeRoot` is checked (missing folder, a file, a symlink out, `.dp/`) and used by code reads.
- **17c.** Against a local bare repository as the remote: push works; a remote that is ahead gives "pull first" and nothing is forced; refused URLs; with a fake askpass, the token is read from the environment and never appears in the process arguments or `.git/config`; `ls-remote` results map to works, refused, can't reach and locked; a person without `push` is refused.
- **Browser:** commit from History; set a remote and push to a local bare repository; the not-pushed count.

## Docs

- **decisions.md:** edit DRF-05 (dp writes git only to commit and push on request), DRF-06 (the template), DRF-07 (repository per project, push), SEC-06 (git-hosting credential and Test connection), HUB-07 (the catalog is never committed by dp). Current state only.
- **CONTRIBUTING** security model: commits and pushes on request, arguments only, hooks respected, never force; the network list gains git hosting; how the token reaches git.
- **README** (History paragraph), **`.claude/CLAUDE.md`** code map (`gitCommit.ts`, the push module, `hub.json` `codeRoot`), **demo/README.md** (tour stop), **manual-test-plan** (a real push to a hosting service, done by hand), **planned_features.md**, **docs/determinism.md** (a row).
- The wave's review file, with the notes for the release entry.

## Out of scope

- Pull, fetch, merge or rebase by dp; branches and tags; signed commits; amend or revert.
- Committing code files (a draft's planned code edits are written on apply and committed by the person with git).
- Splitting `architecture/` out of a code repository's history (a subtree push) or submodules.
- A per-project template for the commit message (one template for 1.0.0).

## Start prompt

```
Run Wave 17 of the designPerspectives plan (part 17a, 17b or 17c: say which). Read
docs/waves/README.md, then docs/waves/wave-17-project-history.md, and follow them: branch
from main as the header says, run the steps with the agents and models in the table, brief
each subagent with files and line ranges and the words "never run git stash, never push",
run the checks, update the docs, and commit by path. Stop and ask me if a "Stop and ask if"
condition is met or an answer this wave needs is missing.
```
