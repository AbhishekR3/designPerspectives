---
status: accepted
kind: policy
date: 2025-06-03
deciders: [Core Banking team, Ana Lima]
affects: [message-gateway, account-ledger, payment-posting]
tags: [integration]
applies-to: Every system that asks the mainframe for something
impacts: [Evolvability:+1, Performance:-0.25]
---

# Give the mainframe one door, the Message Gateway

## Context

Five systems called programs of the mainframe directly. Nobody could change a program without asking all five.

## Decision

Requests of other systems go through the Message Gateway only. It knows the programs behind it; its callers do not. The bank's own staff at a terminal and the files of the night jobs are not requests and stay as they are.

## Consequences

The gateway has to be up whenever the mainframe is needed, so it runs in two regions.

## Compliance

The Core Banking team looks through the gateway's list of callers twice a year. No other access is open in the firewall.
