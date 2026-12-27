---
status: accepted
kind: policy
date: 2026-01-15
deciders: [Security review]
affects: [pipeline-worker, data-warehouse]
tags: [security]
assumptions: [k-0de0000001]
applies-to: Every pipeline, export and event stream that sends data to analytics or to a third party
---

# Mask personal data before it leaves the bank's own systems

## Context

Analytics and third parties do not need names, account numbers or addresses.

## Decision

Personal data is masked or removed in the pipeline before it is loaded or sent. Unmasked data stays in the core banking systems.

## Compliance

The masking step is reviewed whenever it changes. Each week a sample of the Data Warehouse is checked for names, e-mail addresses and account numbers.

## Links

- [General Data Protection Regulation (EU) 2016/679](https://eur-lex.europa.eu/eli/reg/2016/679/oj) — Article 4 says what personal data is
- [The masking step](code:sample_code/pipeline/mask_pii.py#L3-L7) — The fields it masks
- [Security review notes](local:~/specs/data-masking-review.pdf) — Kept by the security team; ask them for a copy
