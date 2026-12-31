"""Model Trainer: once a month, trains the provider's model again on what the analysts decided."""

import pickle
from pathlib import Path

from .model import MODEL_FILE

PROVIDER_FILE = Path("models/provider.pkl")  # a scikit-learn pipeline, a new one with each release of the provider


def train(cases: list[tuple[list[float], bool]]) -> None:
    rows, was_fraud = zip(*cases)
    model = pickle.loads(PROVIDER_FILE.read_bytes()).fit(rows, was_fraud)
    MODEL_FILE.write_bytes(pickle.dumps(model))
