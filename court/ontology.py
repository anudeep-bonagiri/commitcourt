"""The court's ontology: which kinds of node and which links the graph may hold."""

import re
from functools import lru_cache

from court.config import ROOT

OWL_FILE = ROOT / "data" / "court_ontology.owl"


def _snake(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


@lru_cache
def load() -> tuple[dict[str, str], dict[str, tuple[str, str]]]:
    """({class: iri}, {relation: (domain, range)}) read from the OWL file."""
    from rdflib import OWL, RDF, RDFS, Graph

    graph = Graph().parse(OWL_FILE, format="xml")

    def local(iri) -> str:
        return str(iri).rsplit("#", 1)[-1]

    classes = {local(iri): str(iri) for iri in graph.subjects(RDF.type, OWL.Class)}
    relations = {
        _snake(local(iri)): (
            local(graph.value(iri, RDFS.domain)),
            local(graph.value(iri, RDFS.range)),
        )
        for iri in graph.subjects(RDF.type, OWL.ObjectProperty)
    }
    return classes, relations


def iri_for(kind: str) -> str:
    classes, _ = load()
    if kind not in classes:
        raise ValueError(f"{kind} is not a class of the court's ontology")
    return classes[kind]


def check_link(source_kind: str, relation: str, target_kind: str) -> None:
    _, relations = load()
    if relations.get(relation) != (source_kind, target_kind):
        raise ValueError(
            f"The ontology does not allow {source_kind} {relation} {target_kind}"
        )
