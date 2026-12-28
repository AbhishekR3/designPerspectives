# Wave 29: System Testing, basic, on by default

|                 |                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned. The scope is settled (RUN-06, RUN-07); details marked [Proposal] are the wave agent's. Ready to run after Wave 26                                                                                                                                                                                                                                                                                                                  |
| **Branch**      | `feat/w29-testing-basic`, from `main`                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Size**        | S–M                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Release**     | 0.14.0 (with Waves 37, 21b and 36)                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Depends on**  | [Wave 26](wave-26-review.md) (the `testing` permission and the person's name for "who paused this call"). [Wave 1](wave-01-review.md) (data blocks, labels and the preview for "Send this call to BMO"). Better after [Wave 33](wave-33-review.md) (a long call fits the window in pieces) and [Wave 27](wave-27-review.md) (the 1,000-character sample cap, so "save as example" already says "too long") |
| **Owner items** | System Testing in 1.0.0 as basic testing of calls between services (RUN-06). The non-goal in [../product-vision.md](../product-vision.md): dp is not an IDE and does not step through a service's code; basic testing of calls between services is in 1.0.0                                                                                                                                                                                 |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

System Testing ships in 1.0.0, on by default, as **basic testing of calls between services**: open an intercept point on a line of the diagram, then pause, change, answer and resend local HTTP/1.1 calls, with a run log. A flow is the plan; System Testing is the run. This wave finishes it for 1.0.0: its limits and wording, who did what in a shared session, a way to send one call to BMO, and the demo tour. Basic trace files stay in 1.0.0 (RUN-03); detailed trace analysis is a planned feature after 1.0.0. Nothing is hidden behind a flag.

## What exists today [Fact; re-anchor first]

- System Testing is built and on (RUN-06, RUN-07): `src/core/testing.ts`, `src/core/endpoints.ts`, `src/server/interceptProxy.ts`, `src/server/testSession.ts`, `src/server/routes/testing.ts`, `ui/src/testing/`, `ui/src/hooks/useTesting.ts`. A listener on 127.0.0.1 is created only when a person opens an intercept point; every testing route refuses a browser that is not on this machine; targets are local unless `--allow-target-host`.
- Points resolve against the main model only, never a draft (`testSession.ts:15`).
- Limits in code: `MAX_HELD = 20` paused calls (`testSession.ts:44`), `MAX_CALLS = 200` in the run log (`:45`), `MAX_LOG_BYTES = 32,000,000` of bodies (`:47`), `PRESENCE_MS = 10,000` (`:49`; calls are released when no testing page has asked for 10 s), hold time 120 s (10 to 600), `MAX_HELD_BYTES = 1,000,000` (`interceptProxy.ts:22`; a larger body passes through unpaused).
- One session per project, shared by everyone who may test there; `.dp/testing.json` holds ports, breakpoints, watches and options; real values stay in memory.
- Traces (basic, in 1.0.0, RUN-03): `src/core/traces.ts`, `src/server/routes/traces.ts`, `ui/src/testing/TraceView.tsx`; the trace picker sits in the testing strip (`ui/src/testing/TestingStrip.tsx`). `demo/traces/sample.jsonl` and a tour paragraph in `demo/README.md`.
- The demo system (`src/demo/demoSystem.ts`): `dp serve --demo` starts five services on ports 4200 to 4204.
- BMO reads nothing of System Testing (`src/assistant/` has no reference to testing or intercept).
- No UI string in `ui/src/` or the testing routes says "debug" (checked with `grep -rni debug`); docs and help text are checked in step 1.

## Design [settled; details marked Proposal]

1. **On by default.** No switch. The Test button shows for people who hold `testing` (Wave 26); a project that does not want testing gives no role `testing`. `dp serve --demo` keeps starting the five demo services.
2. **Never "debug".** Every UI string, help card and doc calls it System Testing or "testing calls between services", and a test keeps it so. The help card says: a flow is the plan, System Testing is the run.
3. **Who did what.** With sign-in on, a paused call shows who paused, changed or released it, and the run log keeps the name with each of those actions. With sign-in off, no name.
4. **Limits:**
   - run log in memory: about 1,000 calls (`MAX_CALLS = 1000`), same 32 MB body budget;
   - paused calls at once: a setting in `.dp/testing.json`, default 50 [Proposal: range 1 to 200], changed in the testing settings (`testing`);
   - presence window 30 s (`PRESENCE_MS = 30_000`);
   - bodies: 1 MB stays; the run log says why a call was not paused ("body over 1 MB: passed through without pausing", "no testing page open", "paused-call limit reached").
5. **An optional log file, metadata only:** off by default; when on, one line per call in `.dp/testing-log.jsonl` (readable only by the account that runs dp): time, method, path without the query string, status, relationship, duration. No bodies, no headers. [Proposal] Rotated at 10 MB, one old file kept.
6. **"Send this call to BMO":** a button on a call in the run log or the paused-call card. It opens BMO's preview with the call (method, path, status, headers and bodies after masking by field name) as one data block labelled "observed, masked by field name only", plus the relationship it belongs to. Needs `testing` and `bmo.run`. The preview and its hash apply as for every run; a body too large for the window goes in pieces on Wave 33's turns (which today split only chat questions, imports and labels, and store their answers, so this wave needs turns that are never stored) or, if one body alone does not fit, dp offers the call without its body. Without an LLM: "This needs an LLM: connect one".
7. **A first-use notice** [Proposal, small]: the first time a person opens an intercept point on this machine, one notice says what it opens (a listener on this machine that forwards calls to the target's address; local targets only unless `--allow-target-host`). Remembered per browser.
8. **Basic traces stay in 1.0.0:** the trace picker stays in the testing strip, `registerTraces` stays mounted and the trace view stays part of System Testing's screens. Nothing changes here except that the wording matches RUN-03 (basic trace files only). The demo's sample trace and its tour paragraph stay. Detailed trace analysis (more formats, a live collector, durations, critical path, backtracking from a trace, trace data as BMO evidence) is a planned feature after 1.0.0 and is not built here.
9. **Main model only**, as today.
10. **The demo tour** gains a System Testing chapter that needs no extra flag: start `dp serve --demo`, open an intercept point on the web app's line, pause a call from the demo page, change a value, release, then "Send this call to BMO".
11. **Wave 13's comparison of live calls with the example data** (the rule `contract/live-shape`, a suggestion on the Findings page) runs whenever System Testing has seen a call.

## Determinism

| Output                                       | Class              |
| -------------------------------------------- | ------------------ |
| Calls, the run log, the limits, the log file | computed           |
| BMO's answer about a call                    | proposed, labelled |

Add the rows to `docs/determinism.md`.

## Questions, options and answers

None open. Settled in RUN-06: on by default; never called "debug"; a flow is the plan and System Testing the run; "Send this call to BMO" with masking by field name; about 1,000 calls in memory and an optional metadata-only log; paused-call cap a setting with default 50; presence 30 s; 1 MB kept with a reason in the log; one shared session showing who acted; main model only; basic trace files stay in 1.0.0.

## Stop and ask if

- A route or screen outside testing turns out to need the trace routes.
- Raising a limit breaks the 32 MB body budget or the memory a test measures.
- Masking by field name would let a value through in the BMO block that the run log masks.

## Steps and agents

| #   | Step                                                                                                                 | Agent · model            | Files                                                                                                            | Done when                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | Re-anchor                                                                                                            | Explore · Haiku          | the files in "What exists today"; every "debug" string; `routes/bmo.ts`, `runTask.ts`                            | Anchors confirmed                                                    |
| 2   | Server: limits, the cap setting, presence, reasons in the log, who acted, the metadata log file, traces stay mounted | general-purpose · Opus   | `testSession.ts`, `interceptProxy.ts`, `routes/testing.ts`, `app.ts`, `src/shared/types.ts`                      | Limits tested; no body reaches disk                                  |
| 3   | BMO: the observed-call data block, masking, the task selector                                                        | general-purpose · Opus   | `src/assistant/runTask.ts`, `prompts.ts`, `redact.ts`, `routes/bmo.ts`                                           | Preview shows exactly what is sent; hash checked                     |
| 4   | UI: wording, who acted, settings, the button, the notice, the trace picker kept                                      | general-purpose · Sonnet | `ui/src/testing/`, `ui/src/hooks/useTesting.ts`, `ui/src/common/BmoSheet.tsx`, help cards                        | Keyboard reachable; `cd ui && npm run build` committed               |
| 5   | Tests (not the authors of 2 to 4)                                                                                    | general-purpose · Sonnet | `tests/unit/testing-*.test.ts`, `intercept-proxy.test.ts`, `bmo-*.test.ts`, `tests/browser/testing-mode.spec.ts` | As listed below                                                      |
| 6   | Docs and demo tour                                                                                                   | general-purpose · Sonnet | as in Docs                                                                                                       | All docs updated                                                     |
| 7   | Review                                                                                                               | the wave agent           | —                                                                                                                | `/code-review` (high) and `/security-review` findings fixed or named |

## Required in this wave

- New non-GET routes (the settings, the BMO selector if it is a route) have `ROUTE_RULES` entries (`testing`; `bmo.run` as well for the BMO run).
- Works in a hub (one session per project) and refuses with `--read-only`.
- No real value reaches a disk or git; the log file has no bodies, no headers and no query strings.
- The public-surface snapshot drops the trace routes and gains the settings; the review file says why.
- Static export: unchanged (`dp.run.url` stays a property and a report line).
- `npm run make-demo` changes `demo/` only for the tour text.

## Tests

- 1,000 calls kept, the oldest dropped first; the 32 MB budget still drops old bodies.
- The paused-call cap from the setting (default 50); presence 30 s; each "not paused" reason appears in the run log.
- With sign-in on, paused, changed and released show the person's name; with sign-in off, none.
- The log file: off by default; on, one line per call with only the listed fields.
- "Send this call to BMO": the preview holds the masked call and the label; a secret under a masked field name never appears; without `bmo.run` or `testing` refused; without an LLM the plain message.
- The trace routes answer; the testing screens show the trace picker and the trace view; the trace tests still pass.
- No UI string contains "debug" (a test greps the built strings).
- Browser: the demo tour's chapter end to end with the demo services.

## Docs

- **decisions.md:** edit RUN-06 (basic testing on by default and the numbers above, in plain words), RUN-07 if a wording changes. Current state only.
- **CONTRIBUTING** security model: System Testing on by default; a listener only when a person opens an intercept point; local only; the optional metadata log.
- **README** feature list, **demo/README.md** (the chapter; the trace paragraph stays), **`.claude/CLAUDE.md`** code map (traces stay mounted), **manual-test-plan** (section 14 rows), **docs/determinism.md**.
- [../product-vision.md](../product-vision.md) carries the reworded non-goal; check it reads as this wave built it.
- The wave's review file, with the notes for the release entry.

## Out of scope

- Testing against a draft's endpoints (later, with targets taken from main: a planned feature).
- "Record a flow from here" (a planned feature).
- A masked body log (waits for an editable list of secret field names).
- Comparing live calls with a relationship's sample (the ideas list).
- Detailed trace analysis and telemetry (planned, after 1.0.0); HTTPS and gRPC intercept points; saved test cases.

## Start prompt

```
Run Wave 29 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-29-system-testing-basic.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
