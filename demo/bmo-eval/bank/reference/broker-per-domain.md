---
kind: pattern
tags: [messaging, integration]
characteristics: [scalability, fault tolerance]
rules: []
sources: ["Fundamentals of Software Architecture (2nd ed.), Richards and Ford, pp. 380-384"]
check: false
---

# Broker per domain

## Summary
Message brokers are split along domain lines: the services of one domain use one broker, and other domains have theirs, instead of one broker for everything.

## Signs to look for
- Several broker or queue containers, each linked only to services of one domain.
- Services that publish to a broker owned by their own domain.
- Few or no lines from a service to a broker of another domain.

## Why it helps
A broker problem stays inside one domain. Each broker can be sized for its own traffic, and the infrastructure follows the same lines as the services.

## What to do instead
Use it when domains have different load or availability needs. Costs: a service must know which broker carries each topic it wants, and every extra broker is one more thing to host, watch and pay for. A single broker is simpler and is enough for small systems.

## Example
Orders and Warehouse each have a broker. A traffic spike on orders does not slow the warehouse. The cost is two brokers to monitor.
