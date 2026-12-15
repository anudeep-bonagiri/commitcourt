"""Thin wrapper over Cognee. One event loop thread owns every Cognee call.

An entry is one text plus the typed nodes and links it states. The text is added to
Cognee, chunked and embedded; the nodes are checked against the ontology and stored with
it. The links are facts the court already knows (a case was charged under a statute), so
they are written as they are and not guessed from the wording by a model.
"""

import asyncio
import json
import logging
import os
import threading
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any
from uuid import NAMESPACE_URL, UUID, uuid5

from pydantic import create_model

from court import ontology
from court.config import configure
from court.errors import MemoryUnavailable

DATASET = "court"
TIMEOUT_SECONDS = 180
IMPROVE_SECONDS = 60
log = logging.getLogger("court")
NODES_QUERY = "MATCH (n:Node) RETURN n.id, n.name, n.type, n.properties"
TEXTS_QUERY = (
    "MATCH (c:Node)-[r:EDGE]->(n:Node) WHERE r.relationship_name = 'mentions' "
    "RETURN n.id, c.properties"
)
LINKS_QUERY = (
    "MATCH (a:Node)-[r:EDGE]->(b:Node) RETURN a.id, a.type, r.relationship_name, b.id, b.type"
)


@dataclass(frozen=True)
class Node:
    """A typed node. `key` is its identity: the same kind and key are the same node."""

    kind: str
    key: str
    name: str = ""
    text: str = ""
    props: dict[str, Any] = field(default_factory=dict)

    @property
    def id(self) -> str:
        return str(uuid5(NAMESPACE_URL, f"commit-court/{self.kind}/{self.key}"))


@dataclass(frozen=True)
class Link:
    source: Node
    relation: str
    target: Node


@dataclass(frozen=True)
class Hit:
    """A recalled text with the node it is about."""

    entry: str
    kind: str
    label: str
    node_id: str | None
    text: str
    score: float | None


@dataclass
class GraphView:
    nodes: dict[str, dict[str, Any]]  # id -> {name, kind, **props}
    links: list[tuple[str, str, str]]  # (source id, relation, target id)

    def of_kind(self, kind: str) -> dict[str, dict[str, Any]]:
        return {i: n for i, n in self.nodes.items() if n["kind"] == kind}


_loop: asyncio.AbstractEventLoop | None = None
_loop_lock = threading.Lock()


def _run(coroutine, timeout: float = TIMEOUT_SECONDS):
    """Run a coroutine on the court's own loop thread and wait for it."""
    global _loop
    with _loop_lock:
        if _loop is None:
            _loop = asyncio.new_event_loop()
            threading.Thread(target=_loop.run_forever, name="cognee", daemon=True).start()
            asyncio.run_coroutine_threadsafe(_open(), _loop).result(TIMEOUT_SECONDS)
    future = asyncio.run_coroutine_threadsafe(coroutine, _loop)
    try:
        return future.result(timeout)
    except TimeoutError:
        future.cancel()
        raise MemoryUnavailable("Cognee did not answer in time.") from None
    except MemoryUnavailable:
        raise
    except Exception as error:
        raise MemoryUnavailable(f"Cognee failed: {type(error).__name__}: {error}") from error


def _cognee():
    configure()
    import cognee

    return cognee


async def _open() -> None:
    """Create Cognee's databases and its user, so an empty court can be read too."""
    _cognee()
    from cognee.low_level import setup
    from cognee.modules.users.methods import get_default_user

    await setup()
    await get_default_user()


def recall_is_on() -> bool:
    """COURT_RECALL=off proves the memory is load-bearing: every recall comes back empty."""
    return os.environ.get("COURT_RECALL", "on").lower() != "off"


def entry_id(entry: str) -> UUID:
    return uuid5(NAMESPACE_URL, f"commit-court/entry/{entry}")


@lru_cache
def _point_class(kind: str):
    _cognee()
    from cognee.low_level import DataPoint

    ontology.iri_for(kind)  # refuses a kind the ontology does not have
    return create_model(
        kind,
        __base__=DataPoint,
        name=(str, ...),
        description=(str, ""),
        record=(str, "{}"),
        metadata=(dict, {"index_fields": ["name"]}),
    )


async def _enter(
    entry: str, text: str, node_sets: list[str], nodes: list[Node], links: list[Link], about: Node
) -> None:
    cognee = _cognee()
    from cognee.api.v1.cognify.cognify import (
        build_chunking_tasks,
        resolve_chunk_size,
        resolve_chunker,
    )
    from cognee.modules.pipelines.tasks.task import Task
    from cognee.tasks.ingestion.data_item import DataItem
    from cognee.tasks.storage import add_data_points

    for link in links:
        ontology.check_link(link.source.kind, link.relation, link.target.kind)

    async def enter_nodes(chunks, ctx=None):
        points = [
            _point_class(node.kind)(
                id=UUID(node.id),
                name=node.name or node.key,
                description=node.text,
                record=json.dumps(node.props),
                ontology_valid=True,
                ontology_uri=ontology.iri_for(node.kind),
                belongs_to_set=list(node_sets),
            )
            for node in nodes
        ]
        edges = [(link.source.id, link.target.id, link.relation, {}) for link in links]
        edges += [(str(chunk.id), about.id, "mentions", {}) for chunk in chunks]
        await add_data_points([*chunks, *points], custom_edges=edges, ctx=ctx)
        return chunks

    item = DataItem(
        data=text,
        label=entry,
        data_id=entry_id(entry),
        external_metadata={
            "entry": entry,
            "kind": about.kind,
            "label": about.name or about.key,
            "node_id": about.id,
        },
        literal_text=True,  # never read untrusted text as a path or a URL
    )
    await cognee.add(item, dataset_name=DATASET, node_set=node_sets)
    tasks = [
        *build_chunking_tasks(resolve_chunker(None), await resolve_chunk_size(None)),
        Task(enter_nodes, needs_llm=False),
    ]
    await cognee.run_custom_pipeline(
        tasks=tasks, data=[entry_id(entry)], dataset=DATASET, pipeline_name="court_entry"
    )


def enter(
    entry: str,
    text: str,
    *,
    node_sets: list[str],
    about: Node,
    nodes: list[Node] | None = None,
    links: list[Link] | None = None,
) -> None:
    """Write one entry and wait until it can be recalled. The same entry replaces itself."""
    forget(entry)
    try:
        _run(_enter(entry, text, node_sets, nodes or [about], links or [], about))
    finally:
        _changed()


async def _forget(entry: str) -> bool:
    cognee = _cognee()
    from cognee.modules.data.exceptions import DatasetNotFoundError

    try:
        receipt = await cognee.forget(data_id=entry_id(entry), dataset=DATASET)
    except DatasetNotFoundError:
        return False
    return receipt.get("status") != "not_found"


def forget(entry: str) -> bool:
    """Forget one entry and everything derived from it. False when there was none."""
    try:
        return _run(_forget(entry))
    finally:
        _changed()


async def _recall(query: str, node_sets: list[str], top_k: int) -> list[Hit]:
    cognee = _cognee()
    from cognee.modules.data.exceptions import DatasetNotFoundError

    try:
        found = await cognee.recall(
            query[:2000],
            cognee.SearchType.CHUNKS,
            datasets=[DATASET],
            node_name=node_sets,
            top_k=top_k,
            include_references=True,
        )
    except DatasetNotFoundError:
        return []
    hits = []
    for item in found:
        if item.source != "graph":
            continue
        meta = item.raw.get("external_metadata") or {}
        meta = json.loads(meta) if isinstance(meta, str) else meta
        hits.append(
            Hit(
                entry=meta.get("entry", ""),
                kind=meta.get("kind", ""),
                label=meta.get("label", ""),
                node_id=meta.get("node_id"),
                text=item.text,
                score=item.score,
            )
        )
    return hits


def recall(query: str, node_sets: list[str], top_k: int = 5) -> list[Hit]:
    """The closest texts inside these node sets, best first."""
    return _run(_recall(query, node_sets, top_k)) if recall_is_on() else []


async def _rows(query: str) -> list[list[Any]]:
    cognee = _cognee()
    from cognee.modules.data.exceptions import DatasetNotFoundError

    try:
        found = await cognee.recall(query, cognee.SearchType.CYPHER, datasets=[DATASET])
    except DatasetNotFoundError:
        return []
    return [
        [cell["value"] for cell in item.raw["value"]]
        for item in found
        if item.source == "graph" and isinstance(item.raw.get("value"), list)
    ]


_shown: GraphView | None = None


def shown_graph() -> GraphView:
    """The graph for display. Every phone in the room polls it, so it is only recalled
    again after a write. Decisions never use this copy: they call graph()."""
    global _shown
    if _shown is None:
        _shown = graph()
    return _shown


def _changed() -> None:
    global _shown
    _shown = None


def graph() -> GraphView:
    """The court's typed nodes and the links between them, recalled from the graph."""
    if not recall_is_on():
        return GraphView({}, [])
    classes, _ = ontology.load()

    async def both():
        return await _rows(NODES_QUERY), await _rows(LINKS_QUERY)

    node_rows, link_rows = _run(both())
    nodes = {}
    for node_id, name, kind, raw in node_rows:
        if kind in classes:
            props = json.loads(raw) if raw else {}
            nodes[node_id] = {
                **json.loads(props.get("record") or "{}"),
                "name": name,
                "kind": kind,
                "text": props.get("description", ""),
                "sets": props.get("belongs_to_set") or [],
                "feedback_weight": props.get("feedback_weight"),
            }
    links = [(a, r, b) for a, _, r, b, _ in link_rows if a in nodes and b in nodes]
    return GraphView(nodes, links)


def entry_texts() -> dict[str, str]:
    """Node id -> the text entered about it, recalled from the graph. The counsel's private
    notes are left out: this is for display."""
    if not recall_is_on():
        return {}
    chunks: dict[str, list[tuple[int, str]]] = {}
    for node_id, raw in _run(_rows(TEXTS_QUERY)):
        props = json.loads(raw) if raw else {}
        sets = json.dumps(props.get("belongs_to_set") or [])
        if '"notes_' not in sets and props.get("text"):
            found = (int(props.get("chunk_index") or 0), props["text"])
            chunks.setdefault(node_id, []).append(found)
    return {i: " ".join(text for _, text in sorted(parts)) for i, parts in chunks.items()}


async def _embed(texts: list[str]) -> list[list[float]]:
    _cognee()
    from cognee.infrastructure.databases.vector import get_vector_engine
    from cognee.infrastructure.databases.vector.embeddings.config import get_embedding_config

    if get_embedding_config().embedding_provider != "fastembed":
        raise MemoryUnavailable("The memory map needs the local embedding model.")
    return list(await get_vector_engine().embedding_engine.embed_text(texts))


def embed(texts: list[str]) -> list[list[float]]:
    """Vectors from the local model Cognee already has loaded. Never a paid call."""
    return _run(_embed(texts))


async def _weaken(node_id: str, question: str, answer: str, reason: str) -> None:
    cognee = _cognee()
    from cognee.memory import FeedbackEntry, QAEntry

    session = f"appeal-{node_id}"
    asked = await cognee.remember(
        QAEntry(
            question=question,
            answer=answer,
            used_graph_element_ids={"node_ids": [node_id], "edge_ids": []},
        ),
        dataset_name=DATASET,
        session_id=session,
        self_improvement=False,
    )
    if not asked.entry_id:
        raise MemoryUnavailable("Cognee did not store the appeal's session entry.")
    rated = await cognee.remember(
        FeedbackEntry(qa_id=asked.entry_id, feedback_text=reason, feedback_score=1),
        dataset_name=DATASET,
        session_id=session,
        self_improvement=False,
    )
    if rated.status == "errored":
        raise MemoryUnavailable("Cognee did not store the appeal's feedback.")
    try:
        result = await asyncio.wait_for(
            cognee.improve(DATASET, session_ids=[session], run_in_background=False),
            IMPROVE_SECONDS,
        )
        log.info("improve: %s", [(stage.stage, stage.status) for stage in result.stages])
    except Exception as error:
        # improve applies the feedback first. Its next stage writes the session into the
        # graph with an LLM and stops the run when that fails. weaken() reads the result.
        log.warning("improve stopped early: %s", type(error).__name__)


def _weight(node_id: str) -> float:
    return float(graph().nodes[node_id]["feedback_weight"] or 0)


def weaken(node_id: str, question: str, answer: str, reason: str) -> None:
    """Give a node the worst rating and let cognee.improve lower its feedback weight."""
    before = _weight(node_id)
    _run(_weaken(node_id, question, answer, reason))
    _changed()
    if _weight(node_id) >= before:
        raise MemoryUnavailable("cognee.improve did not apply the appeal. Try it again.")
