---
status: accepted
kind: policy
date: 2025-04-11
deciders: [IT Operations, Security review]
affects: [mail-relay, mailbox-server]
tags: [security]
applies-to: Every service that sends an e-mail to a customer
---

# Send every e-mail to customers through one relay

## Context

Fake e-mails in the bank's name look better every year. A provider can refuse them only when all real ones are signed.

## Decision

E-mails to customers go through the Mail Relay, which signs them and keeps a copy.

## Consequences

A service that wants to send has to be on the relay's list first.

## Compliance

Providers are asked to refuse e-mails without the signature, so one that goes another way does not arrive.
