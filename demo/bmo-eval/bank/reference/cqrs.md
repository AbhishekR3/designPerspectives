---
kind: pattern
tags: [data, communication]
characteristics: [scalability, performance]
rules: []
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 378-379"]
check: false
---

# CQRS

## Summary
Changes (commands) and lookups (queries) are handled by separate models, often with separate data stores, the read store updated from the write side, usually asynchronously. Each side can then be shaped for its job.

## Signs to look for
- Two data stores for the same domain, one written by command components and one read by query components.
- A line from the write side to the read side, usually asynchronous.
- Separate read and write components or containers for the same data.

## Why it helps
Reads and writes often differ in load, security and data shape. Splitting them lets each scale and be protected on its own. The price is eventual consistency and more parts to run.

## What to do instead
Use it when reads far outnumber writes or the two need different models. Skip it for simple create-read-update-delete screens. Say in the model how the read side is updated and how stale it may be.

## Example
A catalogue is updated a few times a day but read thousands of times a second. Edits go to a relational store. A search index, filled from change events, serves the reads.
