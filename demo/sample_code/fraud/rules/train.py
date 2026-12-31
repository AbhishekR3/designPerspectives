"""Model Trainer: once a month, learns from what the analysts decided."""

import pickle

from sklearn.linear_model import LogisticRegression

from .model import MODEL_FILE


def train(cases: list[tuple[list[float], bool]]) -> None:
    rows, was_fraud = zip(*cases)
    model = LogisticRegression(class_weight="balanced").fit(rows, was_fraud)
    MODEL_FILE.write_bytes(pickle.dumps(model))
