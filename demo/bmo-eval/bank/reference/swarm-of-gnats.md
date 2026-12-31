---
kind: anti-pattern
tags: [events, granularity]
characteristics: [maintainability, performance]
rules: [runtime/unread-topic]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 246-249"]
check: true
---

# Swarm of Gnats

## Summary
An event-driven system publishes a very large number of tiny events, one for each small step or field change.

## Signs to look for
- Many topics or event types for one business action, such as one per changed field.
- Consumers that subscribe to five or more event types to follow one flow.
- Event names that describe a field or a technical step, not a business outcome.
- Relationship descriptions that list a long chain of derived events.

## Why it hurts
Consumers must collect many events to understand one change, the broker carries far more traffic than the business does, and the flow is hard to follow. The reverse mistake, one catch-all event, makes each consumer read the body just to learn whether it cares.

## What to do instead
- Shape events around what happened in business terms (a delivery arrived, a refund was approved), not around internal steps.
- When one action changes several values, send them together in one event that says what changed.

## Example
Receiving a delivery publishes PalletScanned, BinAssigned and StockAdjusted for every pallet. One DeliveryReceived event listing the pallets and their bins replaces them.
