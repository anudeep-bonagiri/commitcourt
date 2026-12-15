"""Cases and the law: how they are written into memory and read back out of the graph."""

import json
import re
import threading
from typing import Literal

from pydantic import BaseModel

from court import memory
from court.config import ROOT, store_dir
from court.docket import Commit
from court.errors import CourtError, NotFound
from court.memory import Link, Node

LAW, PRECEDENT, EVIDENCE, ROOM = "law", "precedent", "evidence", "room_verdicts"
DEVELOPMENT = "development"  # checkpoints of this repo, for the clerk
NOTES = {"prosecution": "notes_prosecution", "defense": "notes_defense"}

STATUTE = re.compile(r"^### (Statute \d+\. [^\n]+)\n+(.+?)(?=\n#|\Z)", re.M | re.S)
RULE = re.compile(r"^- ([^.\n]+)\. (.+)$", re.M)
OFFICER = re.compile(r"^- (\w+): (.+) (\S+)$", re.M)
SAMPLE = re.compile(
    r"^Case (?P<number>\d+)\. (?P<name>People v\. .+?) \(\"(?P<title>.+?)\"\)\. .+?"
    r"Charged under (?P<statute>Statute \d+\. [^.]+)\. .*?"
    r"voted (?P<guilty>\d+) guilty to (?P<not_guilty>\d+) not guilty\. "
    r"Verdict: (?P<verdict>NOT GUILTY|GUILTY)\. "
    r"Holding: (?P<holding>.+?) Sentence: (?P<sentence>.+)$",
    re.M,
)


class Issue(BaseModel):
    """What became of the sentence: the GitHub issue, or why there is none."""

    opened: bool
    url: str | None = None
    reason: str


class Case(BaseModel):
    number: int
    name: str
    title: str
    statute: str
    guilty: int
    not_guilty: int
    verdict: Literal["GUILTY", "NOT GUILTY"]
    holding: str
    sentence: str
    source: Literal["sample", "room"]
    status: Literal["entering", "entered", "overruled", "failed"]
    decided_by: Literal["room", "precedent"]  # no default: an unmarked case is not the room's
    cites: list[int] = []
    issue: Issue | None = None

    @property
    def node(self) -> Node:
        return case_node(self.number)


def case_node(number: int) -> Node:
    return Node("Case", str(number))


def statute_node(heading: str) -> Node:
    return Node("Statute", heading)


def commit_node(sha: str) -> Node:
    return Node("Commit", sha)


def case_name(commit: Commit) -> str:
    """Checkpoint ids are ordered by time, so the last characters tell them apart."""
    if commit.checkpoint_id:
        return f"People v. checkpoint {commit.checkpoint_id[-4:]}"
    return f"People v. commit {commit.sha[:7]}"


# --- Loading the two sources ---------------------------------------------------------


def load() -> dict[str, int]:
    """Enter the statutes, procedure, officers and sample cases. What is there is kept.

    Entering a statute again would delete its node, and the link of every case under it.
    """
    if not memory.recall_is_on():
        # Everything would look missing, and entering it again would cut its links.
        raise CourtError("Recall is off, so the court cannot tell what is already entered.")
    present = memory.graph().nodes
    counts = {"court_rules.md": 0, "case_law.md": 0, "checkpoints": 0}
    rules = (ROOT / "data" / "court_rules.md").read_text(encoding="utf-8")
    entries = []
    for heading, text in STATUTE.findall(rules):
        node = Node("Statute", heading, text=text.strip())
        entries.append((f"law:{heading}", f"{heading}. {text.strip()}", node))
    procedure = rules.partition("## Procedure")[2].partition("\n## ")[0]
    for name, text in RULE.findall(procedure):
        entries.append((f"law:{name}", f"{name}. {text}", Node("Procedure", name, text=text)))
    for role, name, emoji in OFFICER.findall(rules.partition("## Officers of the court")[2]):
        node = Node("Counsel", role, name=name, props={"role": role, "emoji": emoji})
        entries.append((f"officer:{role}", f"{role}: {name}", node))
    if not entries:
        raise CourtError("data/court_rules.md has no statutes in the expected form.")
    for entry, text, node in entries:
        if node.id not in present:
            # Officers are not law, so no recall over the law returns them.
            sets = [LAW] if node.kind != "Counsel" else ["officers"]
            memory.enter(entry, text, node_sets=sets, about=node)
            counts["court_rules.md"] += 1
    reports = (ROOT / "data" / "case_law.md").read_text(encoding="utf-8")
    for match in SAMPLE.finditer(reports):
        case = Case(**match.groupdict(), source="sample", status="entered", decided_by="room")
        if case.node.id not in present:
            _enter_case(case, match.group(0), None)
            counts["case_law.md"] += 1
    for path in sorted((ROOT / "data").glob("checkpoint_*.md")):
        text = path.read_text(encoding="utf-8")
        found = re.search(r"\b[0-9A-Z]{26}\b|\b[0-9a-f]{12}\b", text.partition("\n")[0])
        if not found:
            raise CourtError(f"{path.name} has no checkpoint id on its first line.")
        key = found.group(0)
        node = Node("Checkpoint", key, name=f"checkpoint {key[-4:]}", text=text,
                    props={"checkpoint_id": key})  # fmt: skip
        if node.id not in present:
            memory.enter(f"checkpoint:{key}", text, node_sets=[DEVELOPMENT], about=node)
            counts["checkpoints"] += 1
    return counts


def officers(view: memory.GraphView) -> list[dict[str, str]]:
    found = view.of_kind("Counsel").values()
    return [{"role": o["role"], "name": o["name"], "emoji": o["emoji"]} for o in found]


# --- Cases ---------------------------------------------------------------------------


def case_text(case: Case, commit: Commit, facts: str) -> str:
    if case.decided_by == "precedent":
        how = f"The judge ruled without a new vote, following Case {case.cites[0]}."
    else:
        how = f"The room voted {case.guilty} guilty to {case.not_guilty} not guilty."
    return (
        f"Case {case.number}. {case.name} (\"{case.title}\"). {facts} "
        f"Commit {commit.sha[:7]}. Charged under {case.statute}. {how} "
        f"Verdict: {case.verdict}. Holding: {case.holding} Sentence: {case.sentence}"
    )


def _enter_case(case: Case, text: str, commit: Commit | None) -> None:
    sets = [PRECEDENT] if case.source == "sample" else [PRECEDENT, ROOM]
    props = case.model_dump(exclude={"status", "name", "issue"})
    node = Node("Case", str(case.number), name=case.name, text=text, props=props)
    links = [Link(node, "charged_under", statute_node(case.statute))]
    if commit:
        links.append(Link(node, "concerns_commit", commit_node(commit.sha)))
    links += [Link(node, "cites", case_node(number)) for number in case.cites]
    memory.enter(f"case:{case.number}", text, node_sets=sets, about=node, links=links)


def from_graph(view: memory.GraphView) -> list[Case]:
    """Every case in the graph, oldest first. A case an appeal points at is overruled."""
    overruled = {target for _, relation, target in view.links if relation == "overrules"}
    issues = _read_register().get("issues", {})
    cases = [
        Case.model_validate(
            {
                **node,
                "status": "overruled" if node_id in overruled else "entered",
                "issue": issues.get(str(node["number"])),
            }
        )
        for node_id, node in view.of_kind("Case").items()
        if node.get("decided_by")  # a record that does not say who decided it is no case
    ]
    return sorted(cases, key=lambda case: case.number)


def under_statute(view: memory.GraphView, heading: str) -> list[Case]:
    """The cases the graph links to this statute by `charged_under`, newest first."""
    statute = statute_node(heading).id
    linked = {a for a, relation, b in view.links if relation == "charged_under" and b == statute}
    return [case for case in reversed(from_graph(view)) if case.node.id in linked]


def in_force(case: Case) -> bool:
    """Only a vote of the room makes law the judge may apply alone."""
    return case.source == "room" and case.decided_by == "room" and case.status == "entered"


def get(number: int) -> Case:
    for case in from_graph(memory.graph()):
        if case.number == number:
            return case
    raise NotFound(f"There is no case {number} on the record.")


# --- The register: case numbers, verdicts still being written, and the issues opened ---

_register_lock = threading.Lock()


def _register_file():
    return store_dir() / "register.json"


def _read_register() -> dict:
    path = _register_file()
    return json.loads(path.read_text()) if path.is_file() else {"last": 0, "pending": {}}


def _write_register(register: dict) -> None:
    path = _register_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(register))
    temporary.replace(path)


def next_number() -> int:
    """A number is never used twice, even after its case was expunged."""
    with _register_lock:
        register = _read_register()
        on_record = [case.number for case in from_graph(memory.graph())]
        register["last"] = max([register["last"], *on_record]) + 1
        _write_register(register)
        return register["last"]


def record_issue(number: int, issue: Issue) -> None:
    """Note what became of the sentence. It is bookkeeping about GitHub and not precedent.

    Writing the case itself again would delete its node, and every link to it.
    """
    with _register_lock:
        register = _read_register()
        register.setdefault("issues", {})[str(number)] = issue.model_dump()
        _write_register(register)


def file_verdict(case: Case, commit: Commit, facts: str, notes: dict[str, str]) -> None:
    """Enter a verdict. It is written to the register first, so a crash cannot lose it."""
    filing = {
        "case": case.model_dump(),
        "commit": commit.model_dump(),
        "facts": facts,
        "notes": notes,
    }
    with _register_lock:
        register = _read_register()
        register["pending"][str(case.number)] = filing
        _write_register(register)
    _finish(filing)


def _finish(filing: dict) -> None:
    case, commit = Case(**filing["case"]), Commit(**filing["commit"])
    _enter_case(case, case_text(case, commit, filing["facts"]), commit)
    for side, note in filing["notes"].items():
        argument = Node("Argument", f"{side}:{case.number}", name=f"{side} in case {case.number}")
        memory.enter(
            f"note:{side}:{case.number}",
            note,
            node_sets=[NOTES[side]],
            about=argument,
            links=[Link(argument, "argued_in", case.node)],
        )
    with _register_lock:
        register = _read_register()
        register["pending"].pop(str(case.number), None)
        _write_register(register)


def pending() -> list[Case]:
    return [Case(**f["case"]) for f in _read_register()["pending"].values()]


def finish_pending() -> int:
    """Enter the verdicts an earlier run was still writing when it stopped."""
    waiting = list(_read_register()["pending"].values())
    for filing in waiting:
        _finish(filing)
    return len(waiting)
