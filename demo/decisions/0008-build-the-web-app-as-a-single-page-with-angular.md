---
status: accepted
kind: choice
date: 2025-02-17
deciders: [Digital Channels team]
affects: [single-page-application, web-application]
tags: [clients]
impacts: [Performance:+0.5, Deployability:+0.5]
---

# Build the web app as a single page with Angular

## Context

The old site loaded a new page for every click. Two of the four developers have used Angular for years.

## Decision

One page in Angular, served by the Web Application. All calls to the bank's services go through its API Client.

## Alternatives

### Pages made on the server

- Why not now: Every click waits for the mainframe again.

### React

- Why not now: As good, but nobody in the team knows it yet.

## Consequences

The first visit loads more. The API has to stay compatible with a page that somebody left open.
