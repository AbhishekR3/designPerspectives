# Wave 13: Contracts and consumer notifications

|                 |                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Owner answers applied (JSON only, no YAML dependency in this wave; no linked work). Ready to run after Waves 4, 6 and 19                                                                                                                                                                                                                                  |
| **Branch**      | `feat/w13-contracts`, from `main` after Waves 4 and 6 are merged                                                                                                                                                                                                                                                                                          |
| **Size**        | M–L                                                                                                                                                                                                                                                                                                                                                       |
| **Release**     | 0.13.0 (with Waves 14b, 22, 20)                                                                                                                                                                                                                                                                                                                           |
| **Depends on**  | Wave 4 (data access letters), Wave 6 (Findings, acknowledgements). [Wave 19](wave-19-lenses-for-roles.md) (the new lenses and hiding by role, 0.12.0) is built first, so step 4 adds a "contracts" section to the lenses (see step 4). Contract changes are sent through [Wave 34](wave-34-review.md)'s notifications (0.9.0, built): a source added to `NOTICE_SOURCES` in `src/core/notices.ts`, as well as the badge |
| **Owner items** | 19 ([README.md](README.md#where-each-item-went))                                                                                                                                                                                                                                                                                                          |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

When what a service sends out changes, the services that read it are told. A change can come from three places:

- an edit to the model;
- a change to a schema file in the code;
- a different shape seen in a live call.

Consumers are told on the diagram, on the home page, in the bell and notifications, and in CI. Each consumer marks the change as checked when it has looked.

## Owner requests covered

> - When output of service A changes, it should notify service B since service B takes the output of service A as the input. It should notify the user and notify in the UI about this.

## What exists today [Fact]

**What a relationship carries** (`src/shared/types.ts:417-442`)

- Endpoints: `dp.endpoints` `{method, path}`, HTTP only (`types.ts:445-448`).
  - Cleaned by `cleanEndpoints` (`src/core/modelEdits.ts:91-116`).
  - Matched by `endpointMatches` and suggested by `suggestEndpoint` (`src/core/endpoints.ts:32-54`).
- A sample: `dp.example`, up to 1,000 characters (the cap from Wave 27; older longer samples give a `dp check` warning), and `dp.format`, which is free text (`modelEdits.ts:75-78`, `:141-147`).
- Also stages, and samples per flow step (`dp.stepData`, `src/core/flows.ts:26-45`).

**What doesn't exist**

- No schema of any kind is stored: no OpenAPI, JSON Schema or protobuf for payloads.
- No function lists the consumers of a service. The diff marks ancestors only, not neighbours (`src/core/diff.ts:205-221`).

**What helps**

- The shape of samples is compared at the top level only (`compareFields`, `ui/src/inspect/SamplePayload.tsx:26-33`).
- Readers and writers of data are known (`sharedUsage`, `src/core/catalog.ts:118-137`).
- Wave 4 adds CRUD letters to data access.
- A relationship through a broker is two relationships: source → broker → target (COD-08 `via`).

**Ways to tell people**

- Notifications and comment counts (Wave 34).
- Home-page `AttentionItem` (`types.ts:1166-1172`; `src/core/homeSummary.ts:168-240`).
- The bell's "Now" list, built in the browser (`ui/src/App.tsx:591-610`). It stores no list per person (CAN-11).
- Badges on boxes and lines (`ui/src/canvas/BoxesAndLines.tsx:461-503`, `:1141-1151`).

**Other facts this wave relies on**

- There is no YAML library; the scan reads YAML line by line.
- Fingerprints are computed when asked, from the contract file's text. A contract file is a small JSON document, so no cache is needed (Wave 5 no longer builds one).

## Design

1. **A contract** (★Q13.1). `dp.contract` on a relationship holds:
   - `kind`: `openapi`, `jsonschema` or `sample`;
   - `file`: a path in the producer's code;
   - `pointer`: a JSON pointer to the operation or schema;
   - `direction`: `response`, `request`, `message` or `data`.

   Files are read as JSON only in this wave. A team whose specs are YAML exports them to JSON in CI (one command in most spec tools) and points the contract at the JSON file; the weak fallback, the top-level shape of samples, still works. Reading YAML directly is a planned feature (a new dependency, so the owner decides it then).

2. **Fingerprint.**
   - Resolve local `$ref`s, sort the keys, write canonical JSON, and take its sha256.
   - It is computed from the code at a version: the working tree, or a git ref.
3. **Impact index** (`src/core/impact.ts`, new; ★Q13.2). The consumers of A's output are:
   - the callers of A's endpoints (relationships to A whose `dp.endpoints` match);
   - the readers of data A writes (data access);
   - whoever reads a topic A publishes to, through the broker pairs.

   Impact is keyed on endpoints and data, not on which way a line points. Drift and risk can reuse the index later.

4. **Finding changes** (Q13.5).
   - **Model changes.** When a draft changes a contract, endpoints, the sample or format, or the data, the change list and the apply dialog show "Consumers to tell: B, C".
   - **Code changes.** When the current fingerprint differs from the consumer's `dp.contract.seen`, the consumer gets a Finding: "contract changed".
     - Breaking changes are classed by direction, for JSON Schema and OpenAPI:
       - a removed response field;
       - a type change;
       - a new required request field;
       - a removed endpoint.
     - Anything else is "changed, impact unknown".
   - **Live calls.** While System Testing runs (basic testing of calls between services, on by default from [Wave 29](wave-29-system-testing-basic.md)), a body whose top-level shape differs from the sample gives an information Finding. It runs whenever System Testing is running and is the one optional part of this wave; nothing else depends on it. A masked "make a sample from this call" button is a small addition if it fits.
5. **Marking as checked** (★Q13.3). "Mark as checked" sets `dp.contract.seen` on the consumer's relationship. It is a model edit: `draft.edit` in a draft, `edit` on main.
6. **Telling people** (Q13.4).
   - A "needs a look" item of kind `contract-change` on the home page, a count in the bell's "Now", and a notification to the people the change concerns, as a source added to `NOTICE_SOURCES` in `src/core/notices.ts` ([Wave 34](wave-34-review.md)).
   - A badge on the consumer's box and line.
   - `dp contracts [--fail-on breaking|any]` for CI, with a CI example.
   - No email, chat or webhooks.

## Determinism

| Output                                                                 | Class                                        |
| ---------------------------------------------------------------------- | -------------------------------------------- |
| Fingerprints, the impact index, breaking classes for supported formats | computed                                     |
| "Impact unknown"                                                       | stated when dp can't tell                    |
| A different shape in a live call                                       | computed for the top level only, and says so |

## Owner answers

The owner answered Part A and left Part B blank, so every Q below uses its recommendation ([the questions section below](#questions-options-and-answers)).

- **Q13.1:** JSON only (OpenAPI and JSON Schema). No YAML dependency now; the server keeps three runtime dependencies. Trade-off: most real OpenAPI files are YAML, so those teams need the JSON export step. "Read YAML contracts" is a planned feature.
- **Q13.2 to Q13.5:** hold as recommended, below, except that linked work is not offered (it is not part of 1.0.0).
- **Q13.2:** a service's output is its endpoint responses, the messages it publishes and the data it writes; impact is found through endpoints and data, not line direction. The "data it writes" part depends on the data access built in HUB-06; Wave 4's CRUD letters are not needed.
- **Q13.3:** the consumer's line stores the fingerprint it has checked (`dp.contract.seen`); marking it is an ordinary edit.
- **Q13.4:** a computed "needs a look" item, a badge, notifications (a source in `NOTICE_SOURCES`, Wave 34), `dp contracts --fail-on breaking`; no email or webhooks.
- **Q13.5:** dp computes removed fields, type changes, new required request fields and removed endpoints; anything else is "changed, impact unknown".
- **Vision:** this wave is feature F.

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file._

### ★Q13.1 Which contract formats first?

**Analysis** [Fact]

- No schema exists today:
  - `dp.endpoints` is a method and a path (`src/shared/types.ts:445-448`);
  - `dp.example` is a sample.
- There is no YAML library; the scan reads YAML line by line.

**Options**

- OpenAPI and JSON Schema in JSON first.
- YAML through a new dependency.
- AsyncAPI and protobuf later.
- As a weak fallback, the top-level shape of the samples (`ui/src/inspect/SamplePayload.tsx:26-33`).

**Recommended.** JSON first, and ask you before adding a YAML dependency. Are your OpenAPI files YAML?

**Owner's thinking:** Go with what you think is best.

**Applied.** JSON only (OpenAPI and JSON Schema); no YAML dependency in this wave, so the server keeps three runtime dependencies. **Trade-off:** most real OpenAPI files are YAML, so those teams export to JSON in CI first. Reading YAML directly is a planned feature, and the dependency is then your decision.

### ★Q13.2 What "the output of service A" means

**Proposed.** A's output is three things:

1. **The responses of A's endpoints,** read by the callers.
2. **The messages A publishes,** read by whoever reads the topic, through the broker (COD-08 `via`).
3. **The data A writes,** read by its readers (HUB-06).

So dp finds who is affected through endpoints and data, not through which way a line points.

Requests and responses break in opposite ways:

- a new required request field breaks callers;
- a removed response field breaks readers.

**Recommended.** Yes.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: a service's output is its endpoint responses, the messages it publishes and the data it writes.

### ★Q13.3 How a consumer marks a change as checked

**Proposed**

- The consumer's line stores the fingerprint it has checked (`dp.contract.seen`).
- When the current fingerprint differs, the consumer "needs a look".
- "Mark as checked" is an ordinary model edit: `draft.edit` in a draft, `edit` on main.

**Recommended.** Yes.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: the consumer's line stores the fingerprint it has checked (`dp.contract.seen`).

### Q13.4 How people are told

**Recommended**

- A computed "needs a look" item, on the home page and in the bell's "Now".
- A badge on the consumer.
- Notifications (Wave 34).
- `dp contracts --fail-on breaking` in CI.
- No email, chat or webhooks: the bell keeps no stored list per person (CAN-11).

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: a computed 'needs a look' item, a badge, notifications and `dp contracts --fail-on breaking`. No email or webhooks. No linked work (not in 1.0.0).

### Q13.5 Breaking changes

**Recommended.** For JSON Schema and OpenAPI, dp computes these:

- a removed field;
- a type change;
- a new required request field;
- a removed endpoint.

Anything else is "changed, impact unknown".

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended: removed fields, type changes, new required request fields and removed endpoints; anything else is 'changed, impact unknown'.

## Stop and ask if

- Anyone asks for YAML, AsyncAPI or protobuf now. Each is a new reader, and YAML a new dependency.
- ★Q13.2 means something other than responses, published messages and written data.

## Steps and agents

| #   | Step                                                                                                                                                                                                                         | Agent · model            | Files                                                                                                                                                                                              | Done when                                                                                                                                                                                                                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor                                                                                                                                                                                                                    | Explore · Haiku          | The files above                                                                                                                                                                                    | Anchors confirmed                                                                                                                                                                                                                                                                                                |
| 2   | Contract meaning: direction rules, canonical fingerprint, breaking classes                                                                                                                                                   | general-purpose · Opus   | `src/core/contracts.ts` (new), `src/core/impact.ts` (new), `modelEdits.ts`, `types.ts`                                                                                                             | Fingerprints stable; breaking rules correct by direction                                                                                                                                                                                                                                                         |
| 3   | Finding changes, marking as checked, CLI, home and bell                                                                                                                                                                      | general-purpose · Sonnet | `drafts.ts` and `diff.ts` (the impact list), `homeSummary.ts`, `App.tsx`, `src/cli.ts`, `src/server/routes/contracts.ts` (new), `auth.ts`, the notification hook of Wave 34                        | Exit codes correct; ROUTE_RULES added                                                                                                                                                                                                                                                                            |
| 4   | UI: contract field in the panel, badges, impact in the change list and apply dialog; **a `contracts` section added to the lenses** (Wave 19 builds the DevOps, Security and Business lenses first and lists no such section) | general-purpose · Sonnet | `RelationshipPanel.tsx`, `BoxesAndLines.tsx`, `ui/src/drafts/ChangeList.tsx`, `ApplyDialog.tsx`, `src/shared/types.ts` (`SECTIONS`), `src/core/designPerspectivesFile.ts` (the built-in lens list) | Works by keyboard; DevOps, Security, Architect and Engineer show the contract section, Business does not; a lens a person saved before keeps its own choice. The contracts section is one of the data a role's "cannot see" rule can hide: a test checks it is absent from the API for a role that cannot see it |
| 5   | Fixtures and tests (another agent)                                                                                                                                                                                           | general-purpose · Sonnet | `tests/fixtures/contracts/`, `tests/unit/contracts*.test.ts`, `tests/browser/`                                                                                                                     | Tests as listed below                                                                                                                                                                                                                                                                                            |
| 6   | Docs and CI example                                                                                                                                                                                                          | general-purpose · Haiku  | decisions.md, the review file (notes for the release entry, not the CHANGELOG), README, CLAUDE.md, `demo/ci-examples/`, the demo tour (one contract change and its consumer)                       | All docs updated                                                                                                                                                                                                                                                                                                 |
| 7   | Review                                                                                                                                                                                                                       | main session             | —                                                                                                                                                                                                  | `/code-review` (high) findings fixed                                                                                                                                                                                                                                                                             |

## Required in this wave

- **Routes.** `ROUTE_RULES` for marking as checked (`edit`, or `draft.edit` in a draft). GET routes need `open` and apply the hiding rule.
- **Hub.** Consumers in other projects through catalog data are out of scope for the first cut. Say so in the limits.
- **Read-only mode.** Viewing only.
- **System Testing.** The live-call check needs the `testing` permission to start a session; the Finding is read with `open`.
- **Model data.** `dp.contract` and `dp.contract.seen` need units, diff labels, merge, the change list, and the `dp diff` section "Consumers to tell".
- **Static export.** It includes contract references (contracts are in the default list), not fingerprints.

## Tests

- **Fingerprints.** The same whatever the key order or whitespace. Local `$ref`s are resolved.
- **Breaking classes,** in both request and response directions.
- **Impact index.** Callers, readers, and subscribers through a broker.
- **Marking as checked.** "Seen" and "not seen" states; a draft, then apply; a person without `edit` is refused on main.
- **Live calls.** With System Testing running on the demo, a different top-level shape gives an information Finding.
- **`dp contracts`.** Exit codes.
- **Browser.** The consumer badge; marking as checked; the impact list in the apply dialog.

## Docs

- **New decision entry:**
  - what "A's output" means;
  - contracts and fingerprints;
  - impact keyed on endpoints and data;
  - marking as checked as model data;
  - how people are told.
- **README:** contracts.
- **CLAUDE.md:** `contracts.ts` and `impact.ts`.
- **The review file** (not the CHANGELOG, which the release change writes): this wave's entries.
- **`docs/determinism.md`:** rows for this wave.

## Out of scope

- YAML, AsyncAPI and protobuf.
- Consumers across hub projects.
- Email, chat and webhooks.
- Comparing nested JSON in live calls (an idea).
- Linked work for the consumer (not part of 1.0.0).

## Start prompt

```
Run Wave 13 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-13-contracts.md, and follow them: branch from main as the header says, run
the steps with the agents and models in the table, brief each subagent with files and line
ranges and the words "never run git stash, never push", run the checks, update the docs,
and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an answer
this wave needs is missing.
```
