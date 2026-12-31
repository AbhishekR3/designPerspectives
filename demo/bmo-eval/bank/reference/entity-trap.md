---
kind: anti-pattern
tags: [components, modularity]
characteristics: [maintainability, modularity]
rules: [structure/entity-trap]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 115-116 (Ch. 8, Component-Based Thinking)"]
check: true
---

# Entity Trap

## Summary
Components are cut around the main data records (one per table or noun) instead of around what the system does. Each one collects every feature that touches its record.

## Signs to look for
- Component names that are a data noun plus a vague suffix, such as PatientManager or AccountHandler.
- A component whose only operations are create, read, update and delete for one table.
- Descriptions that name only the data ('patient records') and no business action.
- The same few entity components called by almost every other component.

## Why it hurts
Entity components grow without limit, because every feature touches an entity. Names say little about behaviour, so people cannot tell where a rule belongs.

## What to do instead
- Name components by the job they do: Appointment Booking, Refund Approval, Reminder Sending.
- Write a one-sentence responsibility for each. If it needs 'and', split it.
- If the system truly is just forms over tables, a code generator or low-code tool may fit better than hand-built components.

## Example
PatientManager books visits, sends reminders, bills insurers and stores lab results. Splitting it into Visit Booking, Reminder Sending and Insurance Billing gives each part one clear job and owner.
