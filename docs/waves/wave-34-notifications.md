# Wave 34: Notifications and comment counts

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned. Ready to run after Waves 2 and 26                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Branch**      | `feat/w34-notifications`, from `main`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Size**        | M                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Release**     | 0.9.0 (with Waves 3, 16, 4, 27, 32a). Runs last in the group                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Depends on**  | [Wave 2](wave-02-notes-context-help.md) part 2a (notes and comments, threads of deleted objects). [Wave 26](wave-26-permissions-and-roles.md) (who may open which project). The pre-wave items C-4 (the 6,000-character comment cap, deleting one's own comment), C-5 ("needs a look" for proposed decisions) and C-10 (one file per comment thread). Waves [6](wave-06-findings.md) and [13](wave-13-contracts.md) later add their notices through this wave's list |
| **Owner items** | "Notifications; comment counts in `dp check` or `dp diff`", needed in 1.0 (REC-01)                                                                                                                                                                                                                                                                                                                                                                                   |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A person sees what changed for them since they last looked, in the bell and on the home page: new comments and replies on threads they started or replied to, their drafts changed by someone else or left behind main, decisions that need a look, and BMO questions waiting in the checklist. `dp check` and `dp diff` print comment counts as information lines, never as errors. dp keeps no record of who read what: "seen" lives in the person's browser.

## What exists today [Fact; re-anchor first]

- **The bell** (`ui/src/common/Notifications.tsx`, CAN-11): "standing" items that hold now (a model that did not load cleanly, a draft behind main, decisions that wait, BMO questions) and a log of errors and notices from this tab. It does not list comments. The items are built in `ui/src/App.tsx` (re-anchor near the `NotificationBell` props).
- **Comments** (REC-01): threads about objects, diagrams and the project; one file per thread under `architecture/comments/` after the pre-wave item C-10; each comment has an author and a time.
- **`dp check`** (`checkProject`, `src/core/cliReports.ts:25`) and **`dp diff`** (`diffMarkdown`, `:80`) say nothing about comments.
- **"Needs a look"** for decisions: `src/shared/decisionAlerts.ts`, aligned with the home page by C-5.
- **Preferences** in browser storage: `ui/src/preferences.ts`.
- The UI rechecks the model on window focus (CAN-09); there is no live push from the server.

## Design [Proposal on the details]

1. **One list of notices** computed by the server per request, for the signed-in person (or, with sign-in off, for "you" in this browser), from data that already exists:
   - comment threads with a comment newer than a time the client sends, on threads the person started or replied to, or about an object or diagram they own (`owner` field) [Proposal];
   - the person's drafts: changed by someone else, or behind main;
   - decisions that need a look (the shared rule of `decisionAlerts.ts`);
   - BMO questions open in the checklist.
     Each notice has a kind, a target, a time and a link. A source registry lets later waves add kinds (Wave 6: new findings; Wave 13: a contract a consumer reads changed).
2. **"Seen" in the browser:** the client keeps, per project, the time the person last opened the bell and per-notice dismissals in browser storage, and sends the time with the request. The server stores nothing about reading. Clearing browser data shows everything as new again.
3. **The bell** gains a "Since you looked" section above the standing items, with a count on the button. Opening the bell marks them seen.
4. **The home page:** each project card shows "N new" for the projects the person may open, from the same list. A project the person cannot open (Wave 26) is never counted or named.
5. **Comment counts, information only:**
   - `dp check` adds lines such as "Comments: 12 open threads, 3 about objects not in this version". They never change the exit code.
   - `dp diff --base REF` adds "Comments: 4 new threads, 6 replies since REF", counted from the thread files at the ref and now (git).
   - Both in the JSON forms of the commands as well.
6. **Hidden data:** comments are visible to everyone who can open the project (REC-01), so a comment notice is sent whatever the hiding rules say. If the person cannot see the target, the notice shows it as "a hidden element" with no name. Notices of other kinds never name an object the person may not see. Wave 19's filter applies when it lands; this wave only checks `open`.
7. **The demo:** the demo's made-up history includes two comment threads with replies by different authors, so the bell shows notices on first open, and the tour says where.

## Determinism

| Output                  | Class    |
| ----------------------- | -------- |
| The notices, the counts | computed |
| Nothing here uses BMO   | —        |

## Questions, options and answers

None open. Settled in REC-01: notifications and comment counts in 1.0; counts are information lines, never errors; "seen" kept in browser storage.

## Stop and ask if

- A notice needs server-side state per person (who read what).
- A count would change the exit code of `dp check` or `dp diff`.

## Steps and agents

| #   | Step                                                                                   | Agent · model            | Files                                                                                                                                                | Done when                                               |
| --- | -------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1   | Re-anchor                                                                              | Explore · Haiku          | `Notifications.tsx`, `App.tsx`, `src/core/comments.ts`, `cliReports.ts`, `decisionAlerts.ts`, `ui/src/pages/HomePage.tsx`, `src/core/homeSummary.ts` | Anchors confirmed                                       |
| 2   | The notice list and its source registry; the route; counts in `dp check` and `dp diff` | general-purpose · Sonnet | `src/core/notices.ts` (new), `src/server/routes/readModel.ts` or `comments.ts`, `cliReports.ts`, `src/shared/types.ts`                               | Same input, same list; counts never change an exit code |
| 3   | UI: the bell section, "seen" in browser storage, the home-page counts                  | general-purpose · Sonnet | `Notifications.tsx`, `App.tsx`, `preferences.ts`, `HomePage.tsx`                                                                                     | Keyboard reachable; `cd ui && npm run build` committed  |
| 4   | Tests (not the authors of 2 and 3)                                                     | general-purpose · Sonnet | `tests/unit/notices.test.ts`, `cli-check.test.ts`, `tests/browser/notifications.spec.ts`                                                             | As listed below                                         |
| 5   | Demo and docs                                                                          | general-purpose · Sonnet | `scripts/make-demo.ts`, `demo/README.md`, as in Docs                                                                                                 | `npm run make-demo` output committed                    |
| 6   | Review                                                                                 | the wave agent           | —                                                                                                                                                    | `/code-review` (high) findings fixed                    |

## Required in this wave

- The notice route is a GET (no `ROUTE_RULES` entry needed); it answers only for projects the person may open.
- Works in a hub, in a single project, with sign-in off and with `--read-only`.
- Byte-stable output of `dp check` and `dp diff` for the same input.
- The public-surface snapshot gains the route and the new lines in the command output.
- Static export: not affected (notices are per person and per browser).

## Tests

- A new reply on a thread the person started is a notice; one on another's thread is not (unless the person replied there or owns the target).
- A draft changed by someone else, or behind main, is a notice for its author.
- A notice older than the time sent is not listed; dismissals hide one notice.
- A comment on an element hidden from the person is still a notice, and its target reads "a hidden element".
- In a hub, a project the person cannot open adds nothing and is not named.
- `dp check` and `dp diff` print the counts and keep their exit codes; the JSON forms carry them.
- Browser: open the demo, see the notices, open the bell, the count clears; reload keeps it cleared.

## Docs

- **decisions.md:** edit REC-01 (notices and counts, "seen" in the browser). Current state only.
- **README** feature list, **`.claude/CLAUDE.md`** code map (`notices.ts`), **demo/README.md** (tour stop), **manual-test-plan** (rows), **docs/determinism.md** (a row).
- The wave's review file, with the notes for the release entry.

## Out of scope

- E-mail or other messages outside dp; live push from the server.
- A per-person read record on the server; an audit of who read what.
- Notices about other projects in a project's own bell (the home page covers the hub).

## Start prompt

```
Run Wave 34 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-34-notifications.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
