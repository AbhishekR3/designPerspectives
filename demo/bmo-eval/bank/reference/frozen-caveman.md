---
kind: anti-pattern
tags: [decisions, people]
characteristics: [agility]
rules: []
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, p. 24"]
check: false
---

# Frozen Caveman

## Summary
An architect keeps designing around a risk from a past failure, even when it no longer applies to the new system.

## Signs to look for
- The same concern appears in every decision record, such as 'must be on premises' or 'must have a second database', with no new evidence.
- A technology or constraint is rejected with a reason that points to an old incident.
- Repeated requirements that the current business drivers do not explain.

## Why it hurts
The design carries cost and complexity for a risk that may be small or gone. Better options are ruled out without a fair look.

## What to do instead
- For each recurring constraint, ask what the real risk is today and how likely it is.
- Write the reason in the decision record with a date, and review it when the context changes.

## Example
After one data loss in 2015, every new design must have three copies of every table. The new reporting tool holds only a disposable cache and does not need them.
