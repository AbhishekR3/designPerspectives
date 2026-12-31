---
kind: anti-pattern
tags: [data, coupling]
characteristics: [deployability, maintainability]
rules: [data/shared-database]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 216-218"]
check: true
---

# Shared entity library

## Summary
Services on one database all link the same package of classes for every table. Since each service carries that whole package, altering one table means rebuilding and releasing all of them, even those that never use it.

## Signs to look for
- Two or more containers have lines to the same database container, especially when both write to it (a shared database alone can be fine; the single package is the problem).
- A library or component named Entities, Models, Domain or Common used by many containers.
- Relationship or component descriptions mention a 'shared schema'.

## Why it hurts
Services cannot be released alone, and any schema change has a wide blast radius. Services in effect form one unit that happens to run in several places.

## What to do instead
- Group the tables by business area and give each group its own entity package, so a change reaches only the services that use that group.
- Let one owner write each group and share data through that owner's interface or events.
- Put the few tables every service needs in one small package that a single team changes.

## Example
Seven services use one entities package for forty tables. Renaming a column in Shipment means seven releases. After grouping by business area, it means one.
