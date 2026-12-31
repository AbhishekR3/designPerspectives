---
kind: pattern
tags: [communication, workflow]
characteristics: [scalability, recoverability]
rules: [runtime/event-loop]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 375-378"]
check: false
---

# Choreography or orchestration

## Summary
Services in a workflow either react to each other's events (choreography) or follow a central coordinator (orchestration). Each has its own costs.

## Signs to look for
- Orchestration: one component calls several services in a fixed order and holds the workflow state.
- Choreography: services publish and subscribe to events and no component knows the whole flow.
- A flow diagram whose steps all start from one box, or one that passes through a broker.

## Why it helps
Orchestration gives one place for error handling, state and recovery, but the coordinator limits speed and is a single point of failure. Choreography scales and tolerates faults better, but the flow, state and errors are spread out and harder to follow.

## What to do instead
Use orchestration for complex flows with many error paths. Use choreography for simple flows that need speed and loose coupling. Record the choice in a decision.

## Example
Placing an order has payment, stock and email. Payment and stock may fail and need a rollback, so a coordinator handles them. Sending the email just reacts to an 'order placed' event.
