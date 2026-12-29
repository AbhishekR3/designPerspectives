---
status: accepted
kind: choice
date: 2026-12-26
affects: [api]
impacts: [Scalability:+1.5, Simplicity:-0.5]
---

# Run two copies of the API

## Context

One copy is full at the end of the month.

## Decision

The API runs in two copies behind one address.

## Consequences

A deploy takes longer.

## Compliance

No loops between the containers: structure/cycle.
