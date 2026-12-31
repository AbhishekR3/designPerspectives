---
status: accepted
kind: choice
date: 2025-09-15
deciders: [Financial Crime team, Security review]
affects: [scoring-api, risk-rules]
tags: [security]
impacts: [Security:+1, Performance:+0.5, Simplicity:-0.5]
---

# Score payments on our own machines

## Context

A score is needed within 300 ms, for every payment, and says a lot about a customer. This holds for the model of any provider, also of the next one (0004).

## Decision

The rules and the provider's model both run in the bank's data centre. We train that model again every month on our own cases. The provider sees no payment.

## Alternatives

### Call the provider for each payment

- Why not now: Takes 250 ms on a good day, and every payment would leave the bank.

## Consequences

The team runs the machines itself and has to know when a newly trained model is worse than the old one.
