# Wave 17 review: Project history

|               |                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| **Wave**      | 17, Project history: 17a (commit), 17b (a repository per project, a code folder per hub project) and 17c (push); changes to DRF-05, DRF-06, DRF-07, HUB-01, HUB-04, HUB-05, HUB-07, SEC-02, SEC-04, SEC-06 and SEC-07 |
| **Release**   | 0.12.0 (with Waves 9, 11, 18, 19)                                                                     |
| **Branches**  | `feat/w17a-commit`, `feat/w17b-own-repository`, `feat/w17c-push`, in a worktree of their own          |
| **Merges**    | 17a: PR #94, merge commit `7dfae89`, December 25, 2026. 17b: PR #95, merge commit `5111edc`, December 25, 2026. 17c: PR #96, merge commit `275759e`, December 26, 2026 |
| **Size**      | planned L in three parts; built in three parts                                                        |
| **Real runs** | No BMO run: the only change to a prompt is that "ask" lists the two new permissions                   |

## What was built

A person turns a change of the model into a git commit from inside dp, with a message that says what changed. A project can have a repository of its own, and a hub project its own code folder. A person with the permission pushes the commits to the project's remote. dp never forces, never rewrites history and never pulls.

### 17a: Commit

`src/core/gitCommit.ts` and its neighbours (`gitWriteRun`, `gitPlace`, `gitPrograms`, `gitIndex`, `gitNewCommit`, `commitFiles`, `commitMessage`, `commitSetting`), `src/server/routes/commit.ts` and `ui/src/pages/CommitPanel.tsx`.

1. **Commit…** on the History page, for people who hold the permission `commit`: the files, a suggested title, the person's "why", and the rest of the message as dp will write it (DRF-06).
2. **`dp commit [PATH]`** does the same in a terminal, with `-m`, `--on-apply on|off`, `--accept-programs` and `--also-elsewhere`.
3. **Commit each time a draft is applied** is off by default and counts only on the computer where someone switched it on. A refused commit never undoes the apply.
4. **Only `architecture/` is committed**, by name. What is staged elsewhere stays staged. dp never amends, resets, merges, stashes or skips hooks.
5. **Programs that a repository names** (hooks, filters, a signing program) start only after one OK, by a person with `hub.admin` on the computer that runs dp, or in its terminal. dp asks again when they change.
6. **What was shown is what goes in.** When the folder changed since, dp asks the person to look again.

### 17b: A repository per project, and a code folder per hub project

`src/core/ownRepository.ts`, `codeFolder.ts`, `codeFolderRecord.ts`, `newProjectFiles.ts`, and the dialog **Settings…** on the home page.

1. **Give this project its own history** in New project, and `dp init --own-history`: an empty repository for the project alone, with `.dp/` ignored. The first commit is made from History.
2. **A code folder per project in a hub** (`codeRoot` in `hub.json`), chosen in New project or under **Settings…** on the project's card. Everything that reads code uses it, and so do commands on that project alone.
3. **A folder outside the hub counts only with a record on the computer that runs dp**, so a `hub.json` that came with a clone shows nothing until someone confirms it, in the browser there or with `dp serve HUB --hub --accept-code-folders`.
4. **The folder is held to the real path that was checked.** A link put in its place later is neither read nor written.
5. **Removing a project** deletes its git history too, but only one that dp made and that holds nothing but the model. The dialog says how many commits go. A folder that `hub.json` names as code is never deleted.

### 17c: Push

`src/core/gitPush.ts`, `gitRemote.ts`, `gitConnect.ts`, `gitTokenRun.ts`, `gitSaid.ts`, `src/server/routes/push.ts`, `src/shared/gitAddress.ts` and `gitTokens.ts`, and on History `PushLine.tsx`, `PushPanel.tsx` and `RemoteDialog.tsx`.

1. **A line on History for each project in git:** no remote, how many commits are not pushed as of the last push or pull, how many of them are not about the architecture, and the last push. It asks nobody.
2. **Push…** asks the remote first, shows the address, the branch and the newest 20 commits, and pushes exactly those. `dp push [PATH]` does the same in a terminal, with exit code 1 when nothing went.
3. **An address counts once it was accepted** on the computer that runs dp, by a person with `credentials` or `hub.admin`, or with `dp push --set-remote`. A person with `push` can propose one. A changed address asks again, whoever changed it.
4. **Never forced, never pulled.** When the remote has commits that are not here, dp says so and gives the command to pull.
5. **Sign-in:** git's own first, then the saved token that was accepted with the address, once, over https only. The token goes to git over a pipe: it is in no argument, environment variable, file or log.
6. **A git token has a host**, sealed with its value (SEC-06, SEC-07). dp gives it to no other host. **Test** on the Credentials page asks the remote it was chosen for.
7. **A repository that holds several projects** needs `push` in each of them, and `hub.admin` when it holds the hub itself. The terminal always works.
8. **The remove dialog** says how many of the commits that go were never pushed.

### Decisions and docs

DRF-05, DRF-06, DRF-07, HUB-01, HUB-04, HUB-05, HUB-07, SEC-02, SEC-04, SEC-06 and SEC-07 say what holds now, and `docs/decisions-history.md` has a line for each. The security model in `docs/CONTRIBUTING.md` has two new parts, "Committing" and "Pushing to a git remote". The user guide, `docs/architecture.md`, `docs/determinism.md` and `docs/planned_features.md` are up to date. The manual test plan has rows MT-DRAFT-648 to 681. The demo tour has stop 33.

### Public surface

`tests/fixtures/surface.json` changed on purpose:

- **17a:** the permission and action `commit`; `dp commit`; `GET` and `POST /api/commit`, `PUT /api/commit/on-apply`, `POST /api/commit/programs`.
- **17b:** `dp init --own-history`; `dp serve --accept-code-folders`; `GET /api/hub/projects/:id/settings` and `PATCH /api/hub/projects/:id`, both `hub.admin`.
- **17c:** the permission `push`, which is no longer reserved, and the action `push.accept` (`credentials` or `hub.admin`); `dp push`; `--host` on `dp credentials add` and `rotate`; `GET` and `POST /api/push`, `POST /api/push/look`, `PUT /api/push/remote`, `POST /api/push/accept`. Looking is a POST because it asks another server.

`workspace.json` and `designperspectives.json` are as before, and no `dp.*` key is new. `hub.json` can hold two more fields, `codeRoot` and `gitByDp` on a project. A saved git token can hold a `host`. `tests/fixtures/compat/` is untouched.

**README:** a new part, "Keep every version", with a new picture of the commit window (`npm run make-screenshots -- history`). Some captions and sentences are shorter or gone, so that the page stays within its limit of 1,500 words. The other pictures are as before.

## How it was checked

- **CI.** Every step passed for each part before its merge. 17a, on `ea5e0d3`: 8,302 unit, API and CLI tests, 636 in the files with time budgets, 1,072 browser tests. 17b, on `5af16d5`: 8,483, 637 and 1,081. 17c, on `5c7f335`: 8,827, 637 and 1,093. The demo and the package were checked each time.
- **Real git, no stand-in for it.** The tests make real repositories in temporary folders. 17c pushes to a real git server over https on this computer (`tests/unit/gitHttpServer.ts`), which asks for a sign-in at different moments, redirects, refuses or cuts the line, and over ssh to a stand-in for the program `ssh`.
- **Tests.** `tests/TESTS.csv` went from 7,520 rows to 8,140. Agents that did not build a part wrote its independent tests and its browser tests.
- **By hand, 17a:** stop 33 of the tour and the rows MT-DRAFT-649, 651, 653, 654 and 655, in a browser and a terminal, with two accounts in a hub.
- **By hand, 17b:** New project with its own history and a code folder, the settings of a project, a folder that is gone and one swapped for a link, and a removal, on a scratch hub.
- **By hand, 17c:** on a scratch hub with two accounts and the https server above: a token refused for another host, a push from the terminal and one from the page, a commit outside `architecture/`, an address proposed by one account and accepted by the other. The token was in no file of the hub, the home folder or dp's settings.

### The reviews

**17a.** Two design reviews came before the first line of code. A correctness review (9 findings), a security audit (2 high, 2 medium, 10 low), an accessibility check, a second look at the fixes (12 findings, one of them high) and `/code-review` (high, 2 findings) followed. What was reproduced with a real git before it was fixed, among others: a commit that wrote outside the repository, a submodule's filter that started, somebody else's commit reported as dp's, and a folder check that took 47.5 seconds.

**17b.** A security audit (1 high, 1 medium, 9 low): a code folder that was swapped for a link showed another project's model. A correctness review (11 findings), an accessibility check (7 fixed), a second look at the fixes (1 medium, 4 low; 7 smaller ones), and `/code-review` (high, 3 findings).

**17c.**

1. **Correctness review** (Opus): no blocker, 5 important findings and 9 minor ones, all fixed. The worst: a push over ssh that arrived was reported as "could not be reached", and what a hook printed was read as the remote's own words.
2. **Security audit** (Opus): no way was found to get a token out. One medium finding, that one very long commit subject could stop the server for minutes, and ten low ones, such as a remote named like the accepted address, to which git then went instead. All are fixed; for names below `localhost` the fix is in the check of git addresses only.
3. **Accessibility check** (Sonnet): 10 findings, all fixed, such as the focus that was lost after an address was accepted. No real screen reader was used.
4. **By hand:** after the address was changed, the page still said that everything was pushed. Fixed.
5. **Independent tests** (Opus): 72, by an agent that did not build it. They showed that what dp noted after a change of the address was wrong for a second branch. It is kept by branch since.
6. **A second look at the fixes** (two agents, Opus): 1 important finding, 1 medium and 6 low ones. The medium one is older: since 17a, a `HEAD` file made for it could stop the server for more than half a minute. Seven are fixed, and the eighth is limit 19.
7. **`/code-review`** (high): 3 findings, all fixed. An address that had lost its `https://` was taken for an ssh address with the token in its path; a damaged credentials file stopped `dp push` also without a token; and an address that an included settings file holds got a second one beside it.

Each of these last ten fixes has a test that fails without it.

## Differences from the wave file

1. **Programs that a repository names need an OK.** The wave file lets hooks run. A `.git` folder that came with a project could then have started any program, so the owner decided on one OK (answers 2 and 5 below).
2. **The list under "Changes:"** compares the last commit with the model now, so that it describes what the commit holds. The wave file took the changes of the draft.
3. **The suggested message** can be edited in its title and its reason, not in the list that dp adds.
4. **A code folder outside the hub** needs a record on the computer that runs dp (answer 3).
5. **An address has to be accepted** before dp pushes there (answer 6). The wave file let anyone with `push` set it.
6. **No askpass program.** The wave file passes the token in an environment variable, which every hook could have read. It goes over a pipe, and only before a hook has started.
7. **A token belongs to one host** and says so in its sealed value. The wave file only said "stored for this remote's host".
8. **Push names the commit that was shown,** not the branch, so a commit made in the meantime does not go along.
9. **More is refused:** a detached HEAD, another git command at work, a remote with several addresses or a separate one for pushing, a mirror, an address that `insteadOf` rewrites, and anything where git would write through a link.
10. **"Stop and ask if":** none fired. No commit needs a path outside `architecture/`, no push needs force or a pull, the git author is git's own identity, and a token reaches no command line, setting or log.

## Limits and not verified

1. **Not tried: a real hosting service, a real ssh server, Linux by hand, a git other than 2.54, a screen reader.** A push to a hosting service is a row for a person in the manual test plan (MT-DRAFT-672 to 676).
2. **An OK for programs** and an accepted address can only be taken back in the record files next to dp's key file, or by accepting another one. They outlive a project whose files stay.
3. **Scripts that a hook calls** are not covered by the OK: dp looks at the hook and the settings, not at what they start.
4. **Tools that write into `.git/config`** can make dp ask for the OK again.
5. **A commit without a reflog:** when two dp processes commit the same files with the same text at once, dp can take the other's commit for its own.
6. **Sparse checkouts** with new files need git 2.34 or later.
7. **`dp commit` and `dp push` in a terminal** know no permissions: whoever has a shell there can do both.
8. **A code folder renamed by letter case only** (on a disk that ignores it) has no code until its settings are opened, `hub.json` changes or dp restarts.
9. **A command on one project below a hub** looks at the hub's default users file, also when the hub is served with `--users`.
10. **While a code folder is gone,** a draft's planned files show in its list of changes and in the viewer, not on the code diagram.
11. **A file added or changed** inside a listed path between the list and the delete of a removal goes too.
12. **The line on History** says what git last knew of the remote. Only **Push…** and **Test connection** ask it.
13. **A token is not used** when the repository has connection settings of its own, or when the server asks for the sign-in only after the `pre-push` hook ran. Git's own sign-in still works there.
14. **A single-project `dp serve`** on a project below a hub looks for saved tokens in the project's own folder and does not check the other projects of a shared repository. `dp push` and the hub do.
15. **In a terminal,** `dp push` counts only its own project's `architecture/` as the architecture; the page counts that of every project in the repository.
16. **Names are not resolved:** a host name that leads to this computer or into a private network passes the check of an address. An admin accepts every address.
17. **At most four git jobs run at once on the server,** and one in a repository: commits, looks, pushes, accepting an address and token tests together. The next one is refused, never queued. A server that answers a push with nothing keeps its place until the limit of 10 minutes.
18. **A push says "nothing arrived" by a second look.** When the connection broke off, the remote may still be at work, and dp says so.
19. **What a hook starts** during a push inherits git's event trace and a setting that maps every branch of the remote (`docs/CONTRIBUTING.md`, "Pushing to a git remote", Limits).
20. **Older, seen on the way:** tests that start a hub in the browser are not in `tests/TESTS.csv`, the home page is wider than a window of 400 pixels, and on the Credentials page the focus is lost when the form to rotate closes.

## Notes for the release entry

- **Added:** **Commit…** on the History page and `dp commit` record the model in git, with a message that lists what changed. The setting "Commit each time a draft is applied" is off by default.
- **Added:** a project can have its own git history, in New project or with `dp init --own-history`.
- **Added:** each project of a hub can have its own code folder, in New project or under **Settings…** on its card.
- **Added:** **Push…** on the History page and `dp push` send the commits to the project's remote, once its address was accepted. dp never forces and never pulls.
- **Added:** a git token has a host, and **Test** works for it. A token saved before has to be typed again once.
- **Added:** the permissions `commit` and `push`. The Architect of the presets holds both. A project whose roles were saved before keeps them as they are: nobody has the two there until somebody with `people.manage` adds them. An older dp refuses a role file that names them.
- **Changed:** a command on one project of a hub, such as `dp check`, reads the code folder that `hub.json` names, and says so. `--code-root` overrides it.
- **Changed:** removing a project with its files deletes its git history too, when dp made it and it holds nothing but the model.
- **Fixed:** `dp credentials restore` took "yes" in a terminal for a no.
- **To say:** a commit holds whole files, so two people's uncommitted edits of `workspace.json` go into one commit. An older dp shows a git token with a host as locked, and refuses a backup that holds one.

## Questions

No question is open. Eight were asked during the wave, on December 25, 2026. The owner's answers as given:

1. **Wave 17 has three parts. Which should be built?** Answer: "All three, in order (Recommended)": each its own branch, reviews, CI run, PR and merge before the next starts; the wave is closed at the end of 17c.
2. **When may dp run the hooks and other programs that a repository names?** Answer: "After one OK per repository (Recommended)": dp lists the programs, asks once on this computer, and asks again only when they change. A repository that names none is never asked about.
3. **Which folders may someone with `hub.admin` choose as a project's code folder?** Answer: "Any, if on this computer (Recommended)": from a browser on the computer that runs dp, any folder that passes the checks; from elsewhere only one inside the hub. `hub.json` can always name one by hand.
4. **What should Push do in a repository that also holds code?** Answer: "Show it, then push (Recommended)": say how many commits are not pushed and how many of them are not about the architecture, ask for a yes, then push all of them.
5. **Who may give the OK for a repository's programs?** Answer: "hub.admin here, or the CLI (Recommended)".
6. **Who decides where a project may be pushed?** Answer: "Accepted once by an admin (Recommended)": a person with `push` may propose an address. It counts once someone with `credentials` or `hub.admin`, or `dp push --set-remote` on the server, accepts it and names the saved token, if any. A changed address asks again.
7. **When a whole hub is one git repository, who may push it?** Answer: "Need `push` in all of them (Recommended)", and `hub.admin` when the repository holds the hub itself. The terminal on the server always works.
8. **What about linked copies that the shared catalog changed?** Answer: "Commit and list them (Recommended)". HUB-07 says that dp never commits them on its own.

The section "Questions, options and answers" of the wave file, copied word for word:

> None open. Settled in DRF-05, DRF-06 and DRF-07: commit with the conventional template above; commit on apply off by default; the project folder as its own repository, opt-in at creation, with a per-project code folder in a hub; push on request with the `push` permission, never force, "pull first" when the remote is ahead; git's own credential first and a sealed token as the fallback; Test connection with `git ls-remote`.

## Feedback

_(empty: for the owner)_
