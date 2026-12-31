"""Feature Builder: turns a payment into the numbers that the rules and the model look at."""

from datetime import datetime, timezone

PAID_BEFORE: set[tuple[str, str]] = set()  # account and payee; filled at the start from last year's payments


def build_features(payment: dict) -> dict[str, float]:
    now = datetime.now(timezone.utc)
    return {
        "amount_pounds": payment["amountPence"] / 100,
        "is_night": 1.0 if now.hour < 6 else 0.0,
        "is_round_amount": 1.0 if payment["amountPence"] % 10_000 == 0 else 0.0,
        "payee_seen_before": 1.0 if (payment["account"], payment["payee"]) in PAID_BEFORE else 0.0,
    }
