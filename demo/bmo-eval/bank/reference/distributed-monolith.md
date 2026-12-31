---
kind: anti-pattern
tags: [coupling, deployment]
characteristics: [deployability, agility, fault tolerance]
rules: [data/shared-database, data/several-writers, runtime/long-chain]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, p. 38 (named in passing)"]
check: true
---

# Distributed Monolith

## Summary
A system split into many services that still cannot change or deploy alone. It has the costs of a network and the coupling of one program.

## Signs to look for
- Services call each other synchronously in long chains (A calls B calls C calls D).
- Two or more services write the same database.
- Services share a library with domain types, so a change forces all of them to redeploy.
- Services are always released together, or the relationship descriptions say 'must be deployed with'.

## Why it hurts
One failure or slow call spreads along the chain. Each release needs coordination, so the benefits of separate services are lost.

## What to do instead
- Give each service its own data and a stable contract.
- Replace long call chains with events or merge services that always change together.
- Keep domain types out of shared libraries.

## Example
Checkout, Pricing and Stock are three services on one schema. A new price column needs all three to ship on the same day.
