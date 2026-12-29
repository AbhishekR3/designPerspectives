# Wave 29 review: System Testing, basic, on by default

|               |                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Wave**      | 29, System Testing, basic, on by default; changes to RUN-02, RUN-06, COD-03, COD-08 and COD-13                       |
| **Release**   | 0.14.0 (with Waves 37, 21b and 36), the third of its group                                                           |
| **Branch**    | `feat/w29-testing-basic`, in a worktree of its own                                                                   |
| **Merge**     | PR #125, merge commit `3ae0bffb`, December 29, 2026                                                                  |
| **Size**      | planned S to M; built larger, as L: about 3,800 lines added in `src/` and `ui/src/`, and 5,350 in `tests/`          |
| **Real runs** | BMO was available: `gemma3:1b` on a local Ollama, a coding agent through the hand-off, and the canned evaluation     |

## What was built

System Testing was there and worked: open an intercept point on a line, pause a call, change it, let it go on. This wave finishes it for 1.0.0. It has the decided limits, says who did what and why a call was not paused, can keep a log file, and lets a person ask BMO about one call.

### The session

`src/server/testSession.ts`, `interceptProxy.ts`, `keptMessage.ts`, `testingLog.ts`, `src/server/routes/testing.ts`, `src/core/testing.ts` (RUN-06).

1. **1,000 calls** in the run log (200 before), with 32 MB of bodies as before. Masked texts are made when they are asked for and not kept, so they no longer take room beside the bodies.
2. **Paused calls:** 50 at once, a setting from 1 to 200 (20 before, fixed), and only while their bodies together stay below 32 MB.
3. **30 seconds** without an open testing page before all paused calls go on (10 before).
4. **Who did what:** paused, changed, released, answered, dropped, sent again, on the call and in its row of the run log. With sign-in off there are no names. A name comes from the sign-in, never from a request.
5. **Why a call was not paused** is in the run log: the body is over 1 MB, no testing page is open, or a limit is reached.
6. **A log file, off by default:** `.dp/testing-log.jsonl`, with time, method, path without the query, status, relationship and duration. No body, header, query, note or name. Only the account that runs dp can read it, and one old file is kept at 10 MB.
7. **Settings and first notice:** the hold time, the number of paused calls and the log file are set in the dialog **Intercept points**. The first point that a browser opens says once what dp opened.

### Send this call to BMO

`src/assistant/observedCall.ts`, `waitingCall.ts`, `runTask.ts`, `ui/src/common/BmoCall.tsx`, `bmoCallText.ts` (RUN-02, COD-08, COD-13).

8. **A button on a call, paused or finished.** BMO's preview opens with the relationship and the call, labelled "observed, masked by field name only". It is the task `explain` with a template of its own, `explain-call@1`, and a cite kind `call` that names lines of the request or the reply.
9. **dp says in its own words what a person did with the call:** the request was changed by hand, for example. It never says who.
10. **On every route.** A direct run writes nothing that the call holds to disk. For the hand-off folder and the command backend the masked call is written to `architecture/import/handoff/bmo/`, and the preview says so first. dp removes it when the answer is read, when the command ends, when the run log is cleared (dp asks first if an unread answer is there), when a hub takes the project off its list, and when `dp serve` starts or stops (not with `--read-only`), also when its terminal is closed.
11. **A call too large for the model** is asked in at most 20 numbered pieces, each with its own preview and answer, or without its bodies. Nothing is stored and nothing combines the pieces. An answer can be copied before the sheet is closed.
12. **Who may:** `testing` and `bmo.run`, on this computer, on the main model, and no role with a "Cannot see" list. The terminal cannot do it.

### Hidden values and hostile input

13. **One rule says what is hidden,** for JSON, forms, queries, parameters of a path, headers and addresses. A name counts through up to three levels of encoding, and a value that itself holds JSON or a form with a secret name is hidden whole. Before the wave, `user%5Bpassword%5D=…` and JSON inside a string were shown in the run log.
14. **No odd message ends dp.** An unexpected error ends one call and not the server, a header or an address with characters that do not belong there is refused, and a WebSocket connection is cut when its point closes.
15. **"Only from this computer"** goes by the connection, not only by what the request says of itself, and a page that waits for news is asked for its sign-in and its right again.

### The page, for everyone

`ui/src/testing/`, `ui/src/hooks/useTesting.ts`, `useFocusKept.ts`.

16. The run log draws 100 calls at a time. A long path wraps.
17. **By keyboard and with a screen reader:** a line of any diagram can be selected with Enter or Space, the focus stays in the panel when a call takes the place of what had it, and a paused call is announced.
18. A call that is paused while someone types does not take the field away.
19. A person without `testing` still finds the Test button, for the trace view. It says why no call can be paused.

### The demo and the docs

Stop 9 of the [tour](../../demo/README.md) pauses a payment, changes it, finds it held, and shows the call to BMO. `demo/bmo-eval/` has two new cases with six answers. The user guide, the security model in [CONTRIBUTING.md](../CONTRIBUTING.md), `docs/determinism.md`, and MT-DRAFT-826 to 836 in the [manual test plan](../manual-test-plan.md) are new or changed.

### Public surface

**Nothing changed** in the routes, commands, flags, exit codes, permissions and `dp.*` keys (`npm run surface:check`). The settings go through `PUT /api/testing/options`, which was there, and a call goes through BMO's own routes. The trace routes stay, because basic traces stay in 1.0.0 (RUN-03). `.dp/testing.json` has two more settings, `maxHeld` and `logFile`; a file without them reads as before.

**README:** a short section, "Watch a real call", with a new picture of a paused call. About a dozen other sentences are shorter and two are gone, so that the page stays within its limit of 1,500 words.

## How it was checked

- **CI.** The full CI steps, run on this computer, passed on the last commit that changes code (`e6ddfd0a`): 12,553 unit, API and command-line tests and 1,383 browser tests, with no failure. Only documentation and the list of tests changed after it.
- **Tests.** 218 more than before the wave (130 unit, 63 API, 25 browser), 10,547 in all (`tests/TESTS.csv`). New files: `testing-acts`, `testing-limits`, `testing-log-file`, `testing-hostile`, `testing-words`, `testing-call-text`, `bmo-call`, `bmo-call-routes`, `bmo-call-clearing` and `bmo-call-serve` in `tests/unit/`, and `testing-shared`, `testing-a11y`, `testing-bmo` and `bmo-call-pieces` in `tests/browser/`.
- **Random edits.** 1.5 million random messages, each with up to two edits in a row, were tried by hand on the final code for a hidden value that comes into sight, or that a `Location` takes to another host, and none did. 20,000 such messages are a test in `testing-hostile.test.ts`.
- **The demo.** `npm run make-demo` changes nothing beyond the wave's own cases and tour text.

### Speed and memory

Measured by `performance-engineer` against `main` on one computer (Apple M6):

| What                                                  | Before                       | Now                    |
| ----------------------------------------------------- | ---------------------------- | ---------------------- |
| A small call through a point, a page open (middle)    | 0.68 ms                      | 0.10 ms                |
| The same with 20 calls at once and 20 watched values  | 3.63 ms                      | 0.93 ms                |
| Memory after 1,000 calls with 1 MB each way           | 1,555 MB, 200 calls kept     | 42 MB, 1,000 calls kept |
| What the page is sent at 100 calls a second           | 16.7 MB a second             | 4.3 MB a second        |
| Hiding the secrets of a 1 MB body, worst case tried   | 190 ms                       | 60 ms                  |

Nothing grows faster than the size of a body (43 kinds of input at four sizes). BMO's preview of a call with two bodies of 1 MB takes 1.7 s, and dp does nothing else in that time.

### BMO

- **`dp bmo eval --canned`:** all 288 canned answers of the 57 cases score as they should.
- **By hand-off,** on a scratch copy of the demo: an agent that knew nothing of the wave answered about a payment. All 7 statements had a source that holds, and the folder was empty once the answer was read. Clearing the run log with an unread answer there asked first. Stopping dp, and closing its terminal, emptied the folder too.
- **With `gemma3:1b`:** the same request ran from end to end in 24 seconds. None of its 60 statements named a source, so dp held them all back. This model shows that nothing breaks, not that answers are good.

### The reviews

1. **Before the build:** the design was read against the decisions and the code (`architect-reviewer`), and the owner approved the plan and chose "all routes, files included" for BMO.
2. **Of the BMO part:** `security-auditor` found nothing high or medium and eight low ones. `code-reviewer` found one high (an answer read back while the next piece was pressed was filed under the wrong piece), three medium and seven low. All are fixed.
3. **Of the server and the page:** `security-auditor` found three medium findings, all older than the wave (names in a second encoding were shown, for example), and nine low ones; `code-reviewer` found ten, five of them older. All are fixed.
4. **Accessibility** (`accessibility-tester`): the focus fell to the page when a paused call took the place of the run log, a line could not be selected by keyboard, and nothing announced a paused call. Fixed, with six browser tests.
5. **Tests by an agent that wrote none of the code** found two more faults (the hint about traces was lost when one answer came later than another; closing the terminal left a waiting prompt). Fixed.
6. **`/code-review`, high, on the whole change:** two important findings, both fixed, with tests. A request that a person typed lost that mark when it was sent again. And the endpoint that dp suggests for a path like `/;jsessionid=1` did not match that path.
7. **`/security-review` on the whole change** (`security-auditor`): nothing high, three medium, five low. Medium: an edit of the `Content-Type`, or of the text around a hidden value, could bring that value into sight; an edited `Location` could take a hidden value to another host; and a secret inside the name of a field was shown. These and three of the low ones are fixed. Of the other two low ones, more secret names are hidden now (`pwd`, `passphrase`, `private_key`, `access_key`), and one is under "Older" below.
8. **Speed** (`performance-engineer`): paused calls held their bodies twice (64 MB where 32 are promised), "Release all" read every body for nothing, and one timed test could not pass. All fixed.
9. **A look at the repairs of 6 to 8** (`security-auditor` and `code-reviewer`, each without the other's report): both found the same two ways around the new check on edits. "•••" typed in codes was put back without a look, and a body that dp does not show could be given the type of a form. They also found a pattern for names that took minutes on a hostile body of 1 MB, a value of zeros only (`0000`) that the check took for nothing, a `\` in a `Location` that other programs than a browser read as another host, a folder `handoff.json` that stopped the clearing of the run log, five repairs that no test covered, and smaller gaps. An older fault came up too: with two hidden values under one name (two `token=`, two cookies), taking the first one out kept the wrong one, and dp refuses that now. All are fixed, each with a test that was seen to fail without its fix.
10. **A last look at those repairs** (`security-auditor`): two older holes and one mistake. A hidden value in an address inside a text body could be sent to another host; a rest made only of zeros or codes could come into sight when a value was cut; and the wider list of names hid the header `Access-Control-Allow-Credentials`. Fixed, with tests that fail without the fix. What came after this look only refuses more edits and shows that header again; it was checked by the tests and by the random edits above, and by no further reviewer.
11. **The docs:** every sentence of this file and of the changed docs was held against the code (`code-reviewer`), and about 25 were corrected.

## Differences from the wave file

1. **BMO is asked on every route.** The rule "observed data is never written to disk" (RUN-02) has an exception now: the masked call in the hand-off folder, until its answer is read. The owner decided it before the build. The optional log file, which the wave file had, is the other one: it holds the path of each call, as the run log shows it.
2. **The Test button stays for people without `testing`,** because it is the only way to the trace view, which RUN-03 keeps in 1.0.0. For them it says that it shows traces.
3. **A large call goes in pieces of its own,** not in Wave 33's turns, which are stored. No last run combines the pieces.
4. **Paused calls are limited by size too** (32 MB). Fifty calls of 1 MB each way could hold 100 MB otherwise.
5. **The public surface did not change.** The wave file expected the trace routes to go and new routes for the settings.
6. **More was hidden than planned:** the wave file took the hiding by field name as it was. The reviews showed that it could be passed by a second encoding or by an edit.
7. **The larger model did most of the work** (Opus, where the wave file planned Sonnet for the page, the tests and the docs).
8. **"Stop and ask if":** no case came up. The memory stays in its budget, no route outside testing needs the trace routes, and what the run log hides is hidden in BMO's block too.

## Limits and not verified

### Hidden values

1. **dp hides by the name of a field.** A secret under no such name stays visible in the run log: a CSV column, a header such as `X-Signature`, a segment of a path, a user name and password before the @ of an address, Base64, prose, and any text that is neither JSON nor form data, such as HTML or XML. BMO's own masking runs after that for a prompt. An ordinary value, such as a customer's name, is not hidden.
2. **A body that dp cannot look through** reads "A binary body, N bytes" in the run log, which does not say why. It goes on unchanged.
3. **"Only from this computer":** a proxy on the same computer that sends requests on under a loopback name, and adds no header that says so, cannot be told from a browser there.

### A call sent to BMO

4. **An answer that comes after the prompt was removed is lost.** An agent that finishes later leaves its answer in the folder until the next hand-off, until the run log is cleared, or until `dp serve` starts or stops. The agent may also keep a copy of what it read.
5. **A second `dp serve` of the same project** on another port removes the prompt that waits for the first one.
6. **A waiting answer cannot be read in the page** once its sheet was closed, when the call has left the run log, is too large by now, or is cut into another number of pieces. Closing the sheet while an answer is being read loses it.
7. **A command run takes the folder over without asking,** also when another task's prompt waits there, as it does for every task.
8. **A project taken off a hub by editing `hub.json`** keeps its waiting prompt until `dp serve` runs on the project's own folder, or until the hub lists it again.

### The page

9. **No side panel under 760 pixels,** which is the app's rule, so also at 200% zoom in a window narrower than 1,520 pixels.
10. **For [Wave 28](wave-28-quality-for-1-0.md)'s accessibility audit:** "Pause next" when pressed has little contrast (about 2.3 to 1); a breakpoint that is off, or in a flow that no point covers, differs by colour and tooltip only; Escape on a line that has the focus drops the focus; a refused setting is announced but not tied to its field.
11. **A problem with the log file** shows in the dialog **Intercept points** only.

### Older, seen on the way, not changed

12. `.dp/users.json`, `credentials.json`, `bmo.json`, `roles-accepted.json` and `.dp/bmo/runs/` are written also when `.dp` itself is a link. System Testing's own files are not.
13. Trace attributes are hidden by the attribute's own name only, so a `?token=` inside the attribute `url.full` shows.
14. A service that sends its reply one byte at a time keeps a call under way for as long as it likes, and a call under way is never dropped from the run log.
15. A hand-off cannot be written while the project has a folder under the name of one of its files (`found.json/`): dp answers with an error.
16. A reply without a length that is no event stream, such as a list of JSON lines, reaches the caller only at its end or at 1 MB. A HEAD reply that dp reads gets `Content-Length: 0`. A status from 100 to 199 typed by hand leaves the caller waiting. A person's change of a JSON body rewrites very large numbers. Of headers that differ only in case, the last one is sent.

**Not tried:** Firefox (it does not start on this computer), Safari itself, a screen reader, the zoom of a real browser, a slow or network disk under the log file, and a run of several hours.

## Notes for the release entry

- **Added:** System Testing says who paused, changed, released, answered, dropped or sent a call again, and why a call was not paused.
- **Added:** "Send this call to BMO": BMO explains one call and whether it fits the model, with your own LLM or agent. Secret values are hidden by field name.
- **Added:** an optional log file of calls, without bodies, headers or queries. Off by default.
- **Added:** a setting for how many calls can be paused at once (50; before, 20 and fixed).
- **Changed:** the run log keeps 1,000 calls (before, 200). Paused calls go on 30 seconds after the last testing page is closed (before, 10).
- **Changed:** the first intercept point that a browser opens says what dp opened.
- **Fixed:** secret values in a second encoding, in JSON inside a string, in a path, in JSON that does not parse and in names of fields are hidden in the run log. An edit can no longer bring a hidden value into sight.
- **Fixed:** odd headers, paths and replies no longer stop dp or leave a call hanging; an event stream that is quiet is no longer cut off; WebSocket connections close with their point.
- **Fixed:** with many large calls in the run log, dp no longer takes more than a gigabyte of memory.
- **Fixed:** a line of a diagram can be selected by keyboard.

## Questions

**None is open.** The questions of this wave were asked and answered before the build, below.

## Questions, options and answers

Copied word for word from the wave file:

> None open. Settled in RUN-06: on by default; never called "debug"; a flow is the plan and System Testing the run; "Send this call to BMO" with masking by field name; about 1,000 calls in memory and an optional metadata-only log; paused-call cap a setting with default 50; presence 30 s; 1 MB kept with a reason in the log; one shared session showing who acted; main model only; basic trace files stay in 1.0.0.

Asked and answered while the plan was made (December 28, 2026):

- **On which routes may a call be sent to BMO?** The choices were only the direct route, which writes nothing to disk, or all routes, where the hand-off and the command backend write the masked call to a git-ignored file until its answer is read. **Answer: "All routes, files included".**

The owner approved with the plan: the Test button stays for people without `testing`; a call that is too large is cut into at most 20 pieces, each with its own preview and answer, nothing stored and nothing combined; and paused calls are limited to 32 MB of bodies as well.

## Feedback

