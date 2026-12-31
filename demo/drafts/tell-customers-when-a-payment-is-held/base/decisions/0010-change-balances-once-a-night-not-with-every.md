---
status: accepted
kind: conditional
date: 2025-06-24
deciders: [Core Banking team]
affects: [batch-scheduler, ledger-database]
tags: [data]
review-by: 2027-06-30
---

# Change balances once a night, not with every payment

## Context

A payment reserves the money at once. The balance itself has always been changed in the night.

## Decision

The Nightly Posting Run moves the day's transactions into the balances. What a customer sees is the balance less what is reserved.

## Alternatives

### Post each payment at once

- Why not now: Every program that reads a balance would have to change.
- Would choose if:
  - the nightly run no longer ended by 05:00
  - customers could pay at night without a break

## Consequences

Balances are locked for most of the night; enquiries answer from a copy.

## Revisit triggers

- [ ] The nightly run ends after 05:00 twice in a month (→ Post each payment at once)
- [ ] Customers may pay at night without a break (→ Post each payment at once)
