---
kind: anti-pattern
tags: [services, granularity]
characteristics: [maintainability, performance]
rules: [structure/too-many-services, runtime/chatty-pair, runtime/long-chain]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 351-352"]
check: true
---

# Grains of Sand

## Summary
Services are cut too small. Each does very little and needs many calls to other services to get anything done.

## Signs to look for
- Many tiny containers with one or two operations each.
- A request that needs more than four or five service calls to finish.
- Pairs of services where one is only ever called by the other, or that always change together.
- Per-service overhead (pipeline, database, on-call) larger than the code it runs.

## Why it hurts
Network calls add delay and failure points. Teams spend time on wiring and deployments and little on features.

## What to do instead
- Merge services that change together or call each other on every request.
- Cut services along domain boundaries, not by function or table.

## Example
Address Validation, Address Formatting and Address Storage are three services. Every address change touches all three, so they become one Address service.
