---
kind: anti-pattern
tags: [layering]
characteristics: [simplicity, performance]
rules: []
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 158-159"]
check: true
---

# Architecture Sinkhole

## Summary
Most requests pass through every layer and no layer does any work on them. The layers add cost and no value.

## Signs to look for
- A layered system where components in the middle layer only call the next layer with the same arguments.
- Component descriptions such as 'passes the request to' or 'forwards to' in the business or service layer.
- Method bodies that are one line and call the layer below.
- Most relationships form a straight chain: UI, service, repository, database, with no logic between.

## Why it hurts
Each layer adds code to write, test and deploy, and adds a hop to every request. A few such requests are normal. When most are, the layering is not helping.

## What to do instead
- Count a sample of requests. If most are pass-through, pick a simpler style.
- Or let simple reads skip some layers, and record each layer that may be skipped with the reason.

## Example
A reporting screen calls ReportService, which calls ReportRepository, which runs one query. Eight of ten screens look the same. A single module with a query function would do.
