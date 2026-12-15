"""The court's public SDK: what happens in a trial, one function per step."""

import re
import unicodedata
from collections.abc import Callable
from typing import Literal

from pydantic import BaseModel, Field

from court import cases, docket, memory, model, prompts
from court.cases import EVIDENCE, LAW, NOTES, PRECEDENT, ROOM, Case
from court.docket import Commit
from court.errors import Conflict, CourtError, NotFound
from court.memory import Hit, Link, Node

QUOTE_LIMIT = 280
EVIDENCE_PARTS = 16  # enough for the longest diff and prompt the docket lets in
LAW_SEARCH = 20  # rules and procedure share one node set, so look past the procedure
CLOSEST_RULES = 4  # the rules closest to the evidence, not all of them
SOURCE_ID = re.compile(r"\[(?=\s*s\s*\d)", re.I)  # the opening bracket of [S9]
Side = Literal["prosecution", "defense"]


class Citation(BaseModel):
    kind: Literal["statute", "case", "evidence"]
    label: str
    quote: str
    node_id: str | None = None


class Speech(BaseModel):
    text: str
    citations: list[Citation]
    model: str | None = None  # the model that wrote this very text


class Charge(BaseModel):
    """What the commit is tried for, with the recalled rule and evidence behind it."""

    statute: str
    supported: bool
    facts: str
    rule: Hit
    evidence: list[Hit]


class Holding(BaseModel):
    holding: str
    sentence: str


# --- What the model is asked to fill in ----------------------------------------------


class SpeechDraft(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    sources: list[str]


class ChargeDraft(BaseModel):
    statute: str = Field(description="The source id of the rule")
    supported: bool
    facts: str = Field(min_length=1, max_length=500)


class ApplyDraft(BaseModel):
    verdict: Literal["GUILTY", "NOT GUILTY"]
    text: str = Field(min_length=1, max_length=1200)
    holding: str = Field(min_length=1, max_length=400)
    sentence: str = Field(min_length=1, max_length=400)
    sources: list[str]


class HoldingDraft(BaseModel):
    holding: str = Field(min_length=1, max_length=400)
    sentence: str = Field(min_length=1, max_length=400)


# --- Sources: what a speaker may cite ------------------------------------------------


class Sources:
    """Recalled texts under short ids. A speaker cites an id, and the court looks it up."""

    def __init__(self, hits: list[Hit]):
        unique = {(hit.entry, hit.text): hit for hit in hits}
        self.by_id = {f"S{i}": hit for i, hit in enumerate(unique.values(), 1)}

    def render(self) -> str:
        body = "\n\n".join(
            f"[{key}] {hit.kind}: {' '.join(clean(hit.label).split())}\n{clean(hit.text)}"
            for key, hit in self.by_id.items()
        )
        return f"<sources>\n{body}\n</sources>"

    def known(self, ids: list[str]) -> list[Hit]:
        return [self.by_id[key] for key in dict.fromkeys(i.strip("[] ") for i in ids)
                if key in self.by_id]  # fmt: skip

    def problem(self, ids: list[str], needs: Callable[[Hit], bool], what: str) -> str | None:
        if any(needs(hit) for hit in self.known(ids)):
            return None
        return f"`sources` must contain the id of {what}."


def clean(text: str) -> str:
    """Text from outside, made safe to stand among the sources.

    Only the court writes a tag or a source id. A commit that contains one keeps its words
    but loses the bracket: there is no `<` left to close the block with, and `[S9]` becomes
    `(S9]`. Invisible characters go first, so none can hide inside an id.
    """
    seen = "".join(c for c in text if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cf"))
    return SOURCE_ID.sub("(", seen.replace("<", "‹").replace(">", "›"))


def _citations(hits: list[Hit]) -> list[Citation]:
    """One citation per node: a long text is recalled in several parts."""
    first = {hit.node_id: hit for hit in reversed(hits)}
    kinds = {"Statute": "statute", "Procedure": "statute", "Case": "case"}
    return [
        Citation(
            kind=kinds.get(hit.kind, "evidence"),
            label=hit.label,
            quote=hit.text[:QUOTE_LIMIT],  # the recalled text itself, never the model's copy
            node_id=hit.node_id,
        )
        for hit in reversed(first.values())
        if hit.kind != "Argument"
    ]


def _case_hit(case: Case, text: str) -> Hit:
    if case.status == "overruled":
        text += " This case was overruled on appeal and may not be followed."
    if case.source == "sample":
        text += " This is a sample case. The room did not decide it."
    return Hit(f"case:{case.number}", "Case", case.name, case.node.id, text, None)


def cases_under(heading: str) -> list[tuple[Case, Hit]]:
    """The cases the graph links to this statute, the room's own first, newest first."""
    view = memory.graph()
    found = cases.under_statute(view, heading)
    found.sort(key=lambda case: case.source != "room")
    return [(case, _case_hit(case, view.nodes[case.node.id]["text"])) for case in found]


def _similar_cases(query: str, known: list[tuple[Case, Hit]]) -> list[Hit]:
    """The closest cases by wording, without repeating the linked ones, with their status."""
    linked = {hit.entry for _, hit in known}
    on_record = {f"case:{case.number}": case for case in cases.from_graph(memory.graph())}
    hits = memory.recall(query, [PRECEDENT], 4)
    return [
        _case_hit(on_record[hit.entry], hit.text)
        for hit in hits
        if hit.entry in on_record and hit.entry not in linked
    ][:2]


def procedure(query: str, top_k: int, keep: int) -> list[Hit]:
    """The court's own procedure on a question, as Cognee recalls it."""
    return [hit for hit in memory.recall(query, [LAW], top_k) if hit.kind == "Procedure"][:keep]


# --- The steps of a trial ------------------------------------------------------------


def _closest_rules(evidence: str) -> list[Hit]:
    """The rules closest to the evidence, best first. Procedure never takes a rule's place."""
    return [hit for hit in memory.recall(evidence, [LAW], LAW_SEARCH) if hit.kind == "Statute"][:CLOSEST_RULES]


def arraign(sha: str) -> Commit:
    """Enter the commit's diff and checkpoint into memory as evidence."""
    commit = docket.find(sha)
    if cases.commit_node(commit.sha).id in memory.graph().nodes:
        return commit
    asked = docket.checkpoint_prompt(commit) or "No checkpoint prompt is on the record."
    diff = docket.diff(commit)
    # A long text is recalled in parts, and only the label goes with every part.
    cut = " (evidence cut short)" if docket.CUT in (asked + diff) else ""
    node = Node("Commit", commit.sha, name=f"{commit.sha[:7]} {commit.subject}{cut}")
    text = (
        f"Commit {commit.sha[:7]}: {commit.subject}\n"
        f"What the author asked the coding agent:\n{asked}\n\nThe diff:\n{diff}"
    )
    nodes, links = [node], []
    if commit.checkpoint_id:
        checkpoint = Node(
            "Checkpoint",
            commit.checkpoint_id,
            name=f"checkpoint {commit.checkpoint_id[-4:]}",
            text=asked,
            props={"checkpoint_id": commit.checkpoint_id},
        )
        nodes.append(checkpoint)
        links.append(Link(node, "evidenced_by", checkpoint))
    memory.enter(
        f"evidence:{commit.sha}",
        text,
        node_sets=[EVIDENCE, _own_set(commit)],
        about=node,
        nodes=nodes,
        links=links,
    )
    return commit


def _own_set(commit: Commit) -> str:
    return f"evidence_{commit.sha[:12]}"


def charge(commit: Commit) -> Charge:
    """Find the one statute the evidence breaks, among the statutes recalled for it."""
    evidence = memory.recall(
        f"{commit.subject}: what was asked and what the diff changed", [_own_set(commit)], EVIDENCE_PARTS
    )
    if not evidence:
        raise CourtError("The court's memory returned no evidence, so there is nothing to try.")
    by_meaning = "\n".join(hit.text for hit in evidence)
    rules = _closest_rules(by_meaning)
    if not rules:
        raise CourtError("The court's memory returned no statute, so there is nothing to charge.")
    sources = Sources([*rules, *evidence])

    def is_rule(hit: Hit) -> bool:
        return hit.kind == "Statute"

    draft = model.structured(
        prompts.CHARGE,
        sources.render(),
        ChargeDraft,
        lambda d: sources.problem([d.statute], is_rule, "one rule"),
    )
    rule = sources.known([draft.statute])[0]
    return Charge(
        statute=rule.label,
        supported=draft.supported,
        facts=draft.facts,
        rule=rule,
        evidence=evidence,
    )


def _speak(system: str, task: str, sources: Sources, needs=None, what="", other=None) -> Speech:
    draft, wrote = model.signed(
        system,
        f"{task}\n\n{sources.render()}",
        SpeechDraft,
        lambda d: sources.problem(d.sources, needs or (lambda hit: True), what or "a source"),
        other,
    )
    return Speech(
        text=draft.text, citations=_citations(sources.known(draft.sources)), model=wrote
    )


def argue(side: Side, commit: Commit, charged: Charge) -> Speech:
    """One counsel's argument. Each side reads its own private notes and never the other's."""
    linked = cases_under(charged.statute)
    notes = memory.recall(f"{charged.statute} {charged.facts}", [NOTES[side]], 2)
    past = [*[hit for _, hit in linked[:3]], *_similar_cases(charged.facts, linked)]
    other = model.other_model(side)
    if other:  # AIsa gets no private notes and no cases of the room, only the sample cases
        samples = {f"case:{case.number}" for case in cases.from_graph(memory.graph())
                   if case.source == "sample"}  # fmt: skip
        past, notes = [hit for hit in past if hit.entry in samples], []
    sources = Sources([charged.rule, *charged.evidence[:4], *past, *notes])
    return _speak(
        prompts.COUNSEL.format(role=f"counsel for the {side}", aim=prompts.AIMS[side]),
        f"The charge is under: {charged.statute}",
        sources,
        lambda hit: hit.kind in ("Statute", "Commit"),
        "the rule or the evidence",
        other,
    )


def instruct(commit: Commit, charged: Charge) -> Speech:
    """The judge tells the room the rule and the earlier cases under it."""
    linked = cases_under(charged.statute)
    sources = Sources(
        [
            charged.rule,
            *[hit for _, hit in linked[:4]],
            *_similar_cases(charged.facts, linked),
            *procedure("burden of proof, the vote, citing precedent", 8, 4),
        ]
    )
    return _speak(
        prompts.INSTRUCT,
        f"The charge is under: {charged.statute}",
        sources,
        (lambda hit: hit.kind == "Case") if linked else None,
        "every case under this rule" if linked else "",
    )


def write_holding(charged: Charge, verdict: str, guilty: int, not_guilty: int) -> Holding:
    """Put the room's verdict into words. The verdict itself is already decided."""
    sources = Sources(
        [charged.rule, *procedure(f"what a {verdict.lower()} verdict requires", 6, 3)]
    )
    draft = model.structured(
        prompts.RULING,
        f"What the commit did: {clean(charged.facts)}\nThe vote: {guilty} guilty, "
        f"{not_guilty} not guilty.\nThe verdict: {verdict}.\n\n{sources.render()}",
        HoldingDraft,
    )
    return Holding(
        holding=draft.holding, sentence=draft.sentence if verdict == "GUILTY" else "None."
    )


def notes_for(case: Case, prosecution: Speech, defense: Speech) -> dict[str, str]:
    """What each counsel writes down privately: what they argued and how the room took it."""
    won = case.verdict == "GUILTY"
    vote = f"{case.guilty} guilty to {case.not_guilty} not guilty"
    return {
        side: f"In {case.name}, charged under {case.statute}, I argued: {speech.text} "
        f"The room voted {vote}, so this argument {'won' if did_win else 'lost'}."
        for side, speech, did_win in (
            ("prosecution", prosecution, won),
            ("defense", defense, not won),
        )
    }


def appeal(number: int, reason: str) -> Case:
    """The room overturns a case. It stays on the record, but no one may follow it."""
    view = memory.graph()
    case = cases.get(number)
    if case.status == "overruled":
        raise Conflict(f"{case.name} was already overruled.")
    record = view.nodes[case.node.id]["text"]
    # cognee.improve first: if it fails, the case is untouched and the appeal can be retried.
    memory.weaken(case.node.id, f"Is {case.name} still good law?", record, reason)
    node = Node("Appeal", str(number), name=f"Appeal of {case.name}", text=reason)
    memory.enter(
        f"appeal:{number}",
        f"On appeal the room overruled {case.name}. Reason: {reason}",
        node_sets=[PRECEDENT, ROOM],
        about=node,
        links=[Link(node, "overrules", case.node)],
    )
    return cases.get(number)


def expunge(number: int) -> int:
    """Forget a case, both counsel's notes on it and any appeal of it."""
    cases.get(number)
    for entry in (f"note:prosecution:{number}", f"note:defense:{number}", f"appeal:{number}"):
        memory.forget(entry)
    if not memory.forget(f"case:{number}"):
        raise NotFound(f"There is no case {number} on the record.")
    return number
