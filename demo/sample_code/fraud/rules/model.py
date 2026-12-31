"""Risk Model: the trained model behind one function."""

import pickle
from functools import lru_cache
from pathlib import Path

MODEL_FILE = Path("models/current.pkl")


@lru_cache(maxsize=1)
def _model():
    return pickle.loads(MODEL_FILE.read_bytes())


def predict(features: dict[str, float]) -> float:
    return float(_model().predict_proba([list(features.values())])[0][1])
