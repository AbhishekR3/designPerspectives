"""Event Check: keeps an event out of the topic when it lacks a field the nightly job needs."""

NEEDED = ("event_id", "type", "ts", "user_id")


def problems(event: dict) -> list[str]:
    missing = [f"{name} is missing" for name in NEEDED if not event.get(name)]
    if "balance" in event:
        missing.append("a balance does not belong in a usage event")
    return missing
