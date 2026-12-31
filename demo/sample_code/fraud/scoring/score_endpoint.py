"""Score Endpoint: takes one payment and answers with a score from 0 to 1, within 100 ms."""

from fastapi import FastAPI

from .features import build_features
from .hold import decide
from .rules_client import model_score, rule_score

app = FastAPI()


@app.post("/v1/score")
async def score(payment: dict) -> dict:
    features = build_features(payment)
    total = max(await rule_score(features), await model_score(features))
    await decide(payment, total)
    return {"score": round(total, 2)}
