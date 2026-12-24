---
kind: anti-pattern
tags: [structure, governance]
characteristics: [maintainability, modularity]
rules: [structure/cycle, structure/god-component]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 133-134"]
check: true
---

# Big Ball of Mud

## Summary
A system with no clear structure. Any part may call any other part, and nobody can say where a given function lives.

## Signs to look for
- A component or container diagram where almost every box has lines to almost every other box.
- Cycles: A calls B, B calls C, C calls A.
- Components with no description, or with names like Utils, Common or Helpers that many others call.
- No grouping of components by domain or by layer.

## Why it hurts
An edit shows its effects far from where it was made, so each change needs wide testing and delivery slows down.

## What to do instead
- Choose a top-level split (by domain or by layer) and put each component in exactly one group.
- Add a rule that blocks new lines across group borders, and fix existing ones step by step.
- Break cycles first.

## Example
An order system has 40 components. Invoicing calls Shipping, Shipping calls Customer, and Customer calls Invoicing. A change to a tax field touches all three.
