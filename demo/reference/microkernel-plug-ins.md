---
kind: pattern
tags: [structure, extensibility]
characteristics: [extensibility, adaptability, simplicity]
rules: []
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 193-195, 203-204"]
check: false
---

# Microkernel with plug-ins

## Summary
A small core holds the basic features. Variable or custom behaviour lives in separate plug-ins that the core finds and calls.

## Signs to look for
- One core container or component with several plug-in components, each with a line from the core and no line to other plug-ins.
- A registry or loader in the core that looks plug-ins up by name or type.
- Plug-in names that describe a variant, such as a country, device or customer type.
- Few or no if/else chains in the core on those variants.

## Why it helps
Custom rules stay out of the core, so the core stays simple and stable and new variants are added without changing it. Costs: the core is one deployment unit and scales as one, and plug-ins that depend on each other undo the benefit.

## What to do instead
Use it for products that need per-customer or per-region behaviour. Keep plug-ins independent and give them one entry point. Do not use it when every part needs to scale or deploy on its own.

## Example
A survey tool has a core that collects answers. Each export format (spreadsheet, slide pack, printed summary) is a plug-in. Supporting a new format means adding one plug-in.
