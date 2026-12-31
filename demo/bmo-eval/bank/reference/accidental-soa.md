---
kind: anti-pattern
tags: [integration, coupling]
characteristics: [maintainability, agility]
rules: [structure/god-component]
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 323-324"]
check: true
---

# Accidental SOA

## Summary
An integration bus brought in to link a handful of systems keeps picking up duties until it runs the workflows of the whole system. Nobody chose that; it happened one feature at a time.

## Signs to look for
- One container (a bus, hub or gateway) has a line to or from almost every other container.
- Business rules (pricing, validation, routing by customer) live inside that container, not in the services.
- Removing the bus container would disconnect most of the diagram.
- New features are added as new flows in the bus, not as new services.

## Why it hurts
The bus becomes the one place every team must change. Releases queue up behind it, and an outage there stops everything.

## What to do instead
- Keep the bus for integration only: translate formats and move messages.
- Put business rules in the services that own the domain.
- Limit the bus to the systems that really need it, such as legacy or on-premises ones.

## Example
A shop adds a message bus to connect its old stock system. Over two years it also calculates discounts and checks addresses. Now each change to a discount needs the bus team.
