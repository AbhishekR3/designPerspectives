---
status: accepted
kind: choice
date: 2025-10-08
deciders: [Financial Crime team]
affects: [case-service, case-database]
tags: [data, security]
impacts: [Security:+0.5, Simplicity:-0.25]
---

# Keep fraud cases in a database of their own

## Context

A case says who is suspected of what. Only a few people may read that.

## Decision

Cases live in the Case Database. Only the Case Service writes to it.

## Alternatives

### Tables in the main database

- Why not now: Its administrators could read them.

## Consequences

One more database to run and back up.

## Compliance

`data/several-writers` (One container writes each piece of data): the tables of the Case Database are written by the Case Service alone.
