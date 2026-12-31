"""Hold Decision: opens a case for an analyst when the score is too high."""

import logging
import os

import httpx

HOLD_FROM = 0.8  # the Payments Service holds a payment from the same score on


async def decide(payment: dict, score: float) -> bool:
    if score < HOLD_FROM:
        return False
    case = {"account": payment["account"], "payee": payment["payee"], "score": score}
    try:
        async with httpx.AsyncClient(base_url=os.environ["CASE_SERVICE_URL"]) as cases:
            (await cases.post("/cases", json=case)).raise_for_status()
    except httpx.HTTPError:
        # The score still goes back, so the payment is held; the alert on this line gets the case opened by hand.
        logging.exception("No case was opened for a held payment")
    return True
