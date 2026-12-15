"""Where each remembered item sits in the memory map, from what its text means.

Every text comes from the graph Cognee recalled. It is embedded with the model the court's
memory already runs on this machine (no paid call) and reduced to three dimensions with PCA,
so items about similar things sit near each other. The same texts give the same map.
"""

import hashlib
import re
from typing import Any

import numpy as np

from court import memory
from court.memory import GraphView

TEXT_LIMIT = 240
MOST_PAIRS = 12
CLOSE = 0.6  # below this, pairs share the court's vocabulary and not a subject
LEAST_WORDS = 10  # an item known only by its name is not compared: names alone look alike
SECRETS = (
    re.compile(r"-----BEGIN [^-]*PRIVATE KEY-----.*?(?:-----END [^-]*-----|\Z)", re.S),
    re.compile(r"\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abprs]|AKIA|AIza)[-_A-Za-z0-9]{12,}"),
    re.compile(r"\beyJ[\w-]{8,}\.[\w-]+\.[\w-]*"),
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"),
    re.compile(
        r"(?i)\b[\w-]*(?:api_?key|token|secret|password|credential)\w*[\"']?\s*[=:]\s*[\"']?"
        r"[^\s\"',]{4,}[\"']?"
    ),
)

_vectors: dict[str, np.ndarray] = {}  # sha256 of a text -> its unit vector
_mapped: tuple[GraphView, dict[str, Any]] | None = None


def scrub(text: str) -> str:
    """The map is shown to the whole room, so anything shaped like a secret is cut out."""
    for pattern in SECRETS:
        text = pattern.sub("[removed]", text)
    return text


def _embed(texts: list[str]) -> np.ndarray:
    keys = [hashlib.sha256(text.encode()).hexdigest() for text in texts]
    missing = {key: text for key, text in zip(keys, texts, strict=True) if key not in _vectors}
    if missing:
        found = np.asarray(memory.embed(list(missing.values())), dtype=float)
        found /= np.maximum(np.linalg.norm(found, axis=1, keepdims=True), 1e-9)
        _vectors.update(zip(missing, found, strict=True))
    return np.array([_vectors[key] for key in keys])


def positions(vectors: np.ndarray) -> np.ndarray:
    """PCA to three dimensions, one scale for all axes, inside -1..1."""
    flat = np.zeros((len(vectors), 3))
    if len(vectors) < 2:
        return flat
    centred = vectors - vectors.mean(axis=0)
    _, _, axes = np.linalg.svd(centred, full_matrices=False)
    axes = axes[:3]
    # An axis may come out pointing either way. Fix it, so the map never mirrors itself.
    strongest = np.abs(axes).argmax(axis=1)
    axes = axes * np.where(axes[np.arange(len(axes)), strongest] < 0, -1, 1)[:, None]
    flat[:, : len(axes)] = centred @ axes.T
    return flat / max(np.abs(flat).max(), 1e-9)


def similar(ids: list[str], vectors: np.ndarray, links: list[tuple[str, str, str]]) -> list[dict]:
    """The closest pairs by cosine similarity that the graph does not already link."""
    if len(ids) < 2:
        return []
    linked = {frozenset((a, b)) for a, _, b in links}
    scores = vectors @ vectors.T
    rows, columns = np.triu_indices(len(ids), k=1)
    pairs = []
    for at in np.argsort(-scores[rows, columns], kind="stable"):
        a, b = ids[rows[at]], ids[columns[at]]
        score = float(scores[rows[at], columns[at]])
        if score < CLOSE or len(pairs) == MOST_PAIRS:
            break
        if frozenset((a, b)) not in linked:
            pairs.append({"source": a, "target": b, "score": round(score, 2)})
    return pairs


def chart(view: GraphView) -> dict[str, Any]:
    """{"nodes": {id: {x, y, z, words, text}}, "similar": [...]} for a recalled graph."""
    global _mapped
    if _mapped and _mapped[0] is view:
        return _mapped[1]
    ids = sorted(view.nodes)
    if not ids:
        return {"nodes": {}, "similar": []}
    entries = memory.entry_texts()
    texts = [view.nodes[i]["text"] or entries.get(i) or view.nodes[i]["name"] for i in ids]
    vectors = _embed([f"{view.nodes[i]['name']}. {t}" for i, t in zip(ids, texts, strict=True)])
    nodes = {
        i: {
            "x": round(float(x), 4),
            "y": round(float(y), 4),
            "z": round(float(z), 4),
            "words": len(text.split()),
            "text": scrub(text)[:TEXT_LIMIT],
        }
        for i, text, (x, y, z) in zip(ids, texts, positions(vectors), strict=True)
    }
    told = [n for n, text in enumerate(texts) if len(text.split()) >= LEAST_WORDS]
    pairs = similar([ids[n] for n in told], vectors[told], view.links)
    result = {"nodes": nodes, "similar": pairs}
    _mapped = (view, result)
    return result
