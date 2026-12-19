---
kind: anti-pattern
tags: [people, governance]
characteristics: [agility, maintainability]
rules: []
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 76, 457"]
check: false
---

# Ivory Tower Architect

## Summary
An architect hands down decisions without talking to the people who build and run the system.

## Signs to look for
- Decision records with no named developer, operator or product owner as a participant.
- Decisions that name a product or technology but no driving characteristic or trade-off.
- Comments or questions from the team on the model that were never answered.
- A model whose code paths or technologies do not match the code.

## Why it hurts
Decisions miss practical limits, teams work around them, and the model drifts from the real system.

## What to do instead
- Discuss structural decisions with the people who will build them and record the trade-offs.
- Answer comments and check the model against the code.

## Example
A design requires a graph database. The team has never run one, and the on-call group was not asked. It is replaced three months later.
