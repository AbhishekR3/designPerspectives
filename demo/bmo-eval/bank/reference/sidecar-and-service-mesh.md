---
kind: pattern
tags: [operations, reuse]
characteristics: [observability, security, maintainability]
rules: []
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 334-336, 372-375"]
check: false
---

# Sidecar and service mesh

## Summary
Code for technical concerns every service needs (tracing, metrics, token checks, retry rules) is packaged as a helper that runs beside each service, and a central control layer configures all the helpers as one mesh.

## Signs to look for
- A small container or component deployed beside each service and described as handling logging, security or routing.
- A control-plane container with lines to every sidecar.
- Services that call each other through their sidecars, not directly.

## Why it helps
It keeps operational concerns the same everywhere without coupling domain code. Teams can own their service and still follow common rules. Costs: the helper must be rebuilt for each language or runtime in use, it tends to gain features until it is hard to change, and teams that adapt it on their own end up with different versions.

## What to do instead
Use it for operational concerns only. Keep domain logic and domain types duplicated, not shared. Document what the sidecar must do so teams cannot add domain logic to it.

## Example
Every service has a sidecar that adds a trace id and checks tokens. Changing the token check is a mesh update, not forty releases.
