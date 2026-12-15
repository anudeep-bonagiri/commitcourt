"""Ruling by precedent: the judge applies a verdict the room already gave."""

from pydantic import BaseModel

from court import cases, memory, model, prompts
from court.cases import Case
from court.docket import Commit
from court.memory import Hit
from court.sdk import ApplyDraft, Charge, Sources, Speech, _citations, cases_under, procedure

ALONE = "may the judge rule without a new vote, on an earlier case of the room?"


class PathStep(BaseModel):
    id: str
    label: str
    type: str


class PrecedentRuling(BaseModel):
    verdict: str
    holding: str
    sentence: str
    speech: Speech
    cited: Case
    path: list[PathStep]


def _controlling(linked: list[tuple[Case, Hit]]) -> tuple[Case, Hit] | None:
    """The room's latest case under the statute that is entered and still in force."""
    return next(((case, hit) for case, hit in linked if cases.in_force(case)), None)


def may_rule_on(number: int, statute: str) -> bool:
    """Read the graph again: is this a real case of the room, under this statute, in force?"""
    view = memory.graph()
    return any(
        case.number == number and cases.in_force(case)
        for case in cases.under_statute(view, statute)
    )


def check(commit: Commit, charged: Charge) -> PrecedentRuling | None:
    """Rule on the room's precedent, or return None so that the full trial is held.

    Two things must hold. The graph must link the rule to a case of the room that is in
    force, which code checks. And Cognee must recall the procedure that lets the judge rule
    alone: without it nothing gives the judge that power, and the room is asked.
    """
    linked = cases_under(charged.statute)
    found = _controlling(linked)
    if found is None:
        return None
    case, hit = found
    allowed = procedure(ALONE, 4, 3)
    if not allowed:
        return None
    sources = Sources([charged.rule, hit, *allowed, *charged.evidence])

    def problem(draft: ApplyDraft) -> str | None:
        return (
            sources.problem(draft.sources, lambda h: h.entry == hit.entry, "the room's case")
            or sources.problem(draft.sources, lambda h: h in allowed, "the procedure you follow")
            or (None if case.name in draft.text else f"`text` must name {case.name}.")
        )

    draft = model.structured(
        prompts.APPLY,
        f"The charge is under: {charged.statute}\nThe room's case: {case.name}, "
        f"{case.guilty} guilty to {case.not_guilty} not guilty, verdict {case.verdict}."
        "\nPut in `sources` the ids of the rule, the room's case and the procedure you follow."
        f"\n\n{sources.render()}",
        ApplyDraft,
        problem,
    )
    # An acquittal is no authority for a conviction: the room has to decide that itself.
    if draft.verdict == "GUILTY" and (case.verdict != "GUILTY" or not charged.supported):
        return None
    # The case may have been overturned or expunged while the judge was thinking.
    if not may_rule_on(case.number, charged.statute):
        return None
    cited = sources.known(draft.sources)
    return PrecedentRuling(
        verdict=draft.verdict,
        holding=draft.holding,
        sentence=draft.sentence if draft.verdict == "GUILTY" else "None.",
        speech=Speech(text=draft.text, citations=_citations(cited)),
        cited=case,
        path=_path(commit, charged, case),
    )


def _path(commit: Commit, charged: Charge, case: Case) -> list[PathStep]:
    nodes = memory.graph().nodes
    ids = [cases.commit_node(commit.sha).id, cases.statute_node(charged.statute).id, case.node.id]
    return [
        PathStep(id=i, label=nodes[i]["name"], type=nodes[i]["kind"].lower())
        for i in ids
        if i in nodes
    ]
