"""Calls to the Risk Rules."""

import os

import httpx


async def _ask(path: str, features: dict[str, float]) -> float:
    async with httpx.AsyncClient(base_url=os.environ["RULES_URL"], timeout=0.05) as rules:
        return float((await rules.post(path, json=features)).json()["score"])


async def rule_score(features: dict[str, float]) -> float:
    return await _ask("/rules", features)


async def model_score(features: dict[str, float]) -> float:
    return await _ask("/model", features)
