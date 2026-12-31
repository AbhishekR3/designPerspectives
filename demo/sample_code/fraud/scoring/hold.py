"""Hold Decision: opens a case for an analyst when the score is too high."""

import os

import httpx

HOLD_FROM = 0.8  # the Payments Service holds a payment from the same score on


async def decide(payment: dict, score: float) -> bool:
    if score < HOLD_FROM:
        return False
    async with httpx.AsyncClient(base_url=os.environ["CASE_SERVICE_URL"]) as cases:
        await cases.post("/cases", json={"account": payment["account"], "payee": payment["payee"], "score": score})
    return True
