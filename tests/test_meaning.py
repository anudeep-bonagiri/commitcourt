"""The memory map. The vectors are made up here, so no model is loaded."""

import numpy as np
import pytest

from court import meaning, memory
from court.memory import GraphView

VECTORS = {"tests": [1, 0.1, 0, 0], "keys": [0, 1, 0.1, 0], "vote": [0, 0, 0, 1]}


@pytest.fixture
def asked(monkeypatch):
    """Stand in for Cognee: a text gets the vector of the first subject it names."""
    asked = []

    def embed(texts):
        asked.extend(texts)
        return [next(v for word, v in VECTORS.items() if word in text) for text in texts]

    monkeypatch.setattr(memory, "embed", embed)
    monkeypatch.setattr(memory, "entry_texts", lambda: {"d": "a diff about tests " * 5})
    monkeypatch.setattr(meaning, "_vectors", {})
    monkeypatch.setattr(meaning, "_mapped", None)
    return asked


def view(links=()):
    texts = {"a": "about tests " * 8, "b": "more tests " * 8, "c": "keys " * 12, "d": "", "e": "vote"}
    return GraphView({i: {"name": i, "kind": "Case", "text": t} for i, t in texts.items()}, [*links])


def test_like_texts_sit_together_and_the_map_repeats(asked):
    first = meaning.chart(view())
    at = {i: np.array([n["x"], n["y"], n["z"]]) for i, n in first["nodes"].items()}
    assert np.linalg.norm(at["a"] - at["b"]) < 0.01 < np.linalg.norm(at["a"] - at["c"])
    assert max(abs(value) for point in at.values() for value in point) == 1
    assert first["nodes"]["d"]["words"] == 20, "an item without text uses the text entered about it"
    meaning._mapped = None
    count = len(asked)
    assert meaning.chart(view()) == first
    assert len(asked) == count, "a text is embedded once"


def test_linked_pairs_and_bare_names_are_not_called_similar(asked):
    pairs = meaning.chart(view([("a", "cites", "b")]))["similar"]
    assert {(p["source"], p["target"]) for p in pairs} == {("a", "d"), ("b", "d")}


def test_secrets_are_cut_before_the_text_is():
    shown = meaning.scrub("API_KEY = 'sample-not-a-real-key' and me@example.com and the rest")
    assert "sample-not" not in shown and "example.com" not in shown and "the rest" in shown


def test_an_empty_memory_has_an_empty_map(asked):
    assert meaning.chart(GraphView({}, [])) == {"nodes": {}, "similar": []}
    assert not asked
