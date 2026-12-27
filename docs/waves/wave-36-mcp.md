# Wave 36: An MCP server for coding agents

|                |                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------- |
| **Status**     | Needed for 1.0.0 (PRO-12). **Not ready to run:** the analysis is open (OQ-PRO-3), and there is no design |
| **Branch**     | `feat/w36-mcp`, from `main` after Waves 13, 22, 20 and 29 are merged                                     |
| **Size**       | Not sized until the analysis is done                                                                     |
| **Release**    | 0.14.0 (with Waves 21b and 29)                                                                           |
| **Depends on** | Waves 13, 22 and 20 (what an agent is offered includes them). Waves 26 and 19 (permissions and hiding) are built |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A person's own coding agent connects to dp over the Model Context Protocol (MCP). While it works, it reads the architecture and proposes changes to it as a draft.

## Settled (PRO-12)

- dp is an MCP **server**.
- The agent reads, and proposes changes only into a draft. A person reviews and applies the draft. The agent never changes main.
- It works for one project and across the projects of a hub, on the person's own computer. Serving it over the network is not part of this wave.

## Not settled

Every point is in [OQ-PRO-3](../open_questions.md#oq-pro-3-the-mcp-server-what-it-offers-how-it-is-guarded-and-whether-dp-is-also-a-client), including whether dp is also an MCP client.

## What exists to build on [Fact]

- `dp context`, `dp find`, `dp checklist`, `dp metrics` and `dp check` give model data as text or JSON, with no LLM.
- A draft takes changes through `modelEdits.ts`, and `dp import` turns a checked JSON file into a draft.
- A role's "Cannot see" list is applied by `--as ROLE` on `dp context` and the exports (`src/export/asRole.ts`, `src/core/visibility.ts`; SEC-04).
- The server has three runtime dependencies (Wave 13, Q13.1).

## Next step

Analyse OQ-PRO-3, answer it, then write the Design, Steps, Tests, Docs, "Stop and ask if" and Start prompt sections here.
