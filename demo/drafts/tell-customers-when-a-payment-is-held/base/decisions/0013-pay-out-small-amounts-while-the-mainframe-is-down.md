---
status: accepted
kind: conditional
date: 2026-03-19
deciders: [Branch and ATM team, Priya Shah]
affects: [atm-switch, cash-machine-software]
impacts: [Fault tolerance:+1, Availability:+0.5]
---

# Pay out small amounts while the mainframe is down

## Context

When the mainframe stopped for 40 minutes in February, no machine paid out. Local radio reported it.

## Decision

When no answer comes within four seconds, the ATM Switch allows up to 50 pounds per card and day. The mainframe gets the list later.

## Alternatives

### Read balances from a cache

- Why not now: A stale balance is a bigger risk than a small limit.
- Would choose if:
  - the mainframe were down for more than an hour a month

## Consequences

The bank loses the money that some customers did not have: about 900 pounds in the first half-year.

## Revisit triggers

- [ ] The mainframe is down for more than an hour in a month (→ Read balances from a cache)
