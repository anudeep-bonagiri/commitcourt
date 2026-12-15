"""Run one step of the court in its own process, with the STUB model. Prints JSON.

Usage: court_process.py load | try SHA [GUILTY NOT_GUILTY] | cases | notes
       court_process.py appeal N | expunge N | weight N | crash SHA | finish
       court_process.py precedent SHA | kill ruling|entering|entered SHA
"""

import json
import os
import signal
import sys
import time
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from court import cases, docket, memory, precedent, sdk  # noqa: E402
from court.trial import DONE, Courtroom  # noqa: E402
from tests import stub_model  # noqa: E402


def wait_for(room: Courtroom, phases: tuple[str, ...]):
    for _ in range(600):
        trial = room.trial()
        if trial.phase in phases:
            return trial
        time.sleep(0.1)
    raise TimeoutError(room.trial().phase)


def hold_trial(room: Courtroom, sha: str, guilty: int = 0, not_guilty: int = 0):
    """Run a trial. Without votes it stops where the room would have to vote."""
    room.arraign(docket.find(sha))
    trial = wait_for(room, ("voting", *DONE))
    if trial.phase == "voting" and guilty + not_guilty:
        for number in range(guilty + not_guilty):
            room.vote(uuid4(), number < guilty)
        room.close()
        trial = wait_for(room, DONE)
    while trial.ruling and trial.ruling.verdict == "GUILTY" and not trial.issue:
        time.sleep(0.05)  # the sentence is carried out after the ruling
        trial = room.trial()
    return trial


def main() -> None:
    stub_model.install()
    command, *rest = sys.argv[1:]
    if command == "load":
        out = cases.load()
    elif command == "try":
        votes = [int(value) for value in rest[1:]]
        out = hold_trial(Courtroom(), rest[0], *votes).model_dump()
    elif command == "appeal":
        out = sdk.appeal(int(rest[0]), "STUB reason").model_dump()
    elif command == "expunge":
        out = sdk.expunge(int(rest[0]))
    elif command == "weight":
        out = memory.graph().nodes[cases.case_node(int(rest[0])).id]["feedback_weight"]
    elif command == "crash":
        # Die while the verdict is being written: the case node never gets there.
        cases._enter_case = lambda *_: os._exit(9)
        hold_trial(Courtroom(), rest[0], 3, 0)
    elif command == "precedent":
        # The charge is ready. Only then is recall switched off, and the judge asked again.
        commit = sdk.arraign(rest[0])
        charged = sdk.charge(commit)
        out = {"recall_on": precedent.check(commit, charged) is not None}
        os.environ["COURT_RECALL"], before = "off", len(stub_model.calls)
        out["recall_off"] = precedent.check(commit, charged) is not None
        out["model_asked"] = len(stub_model.calls) > before
    elif command == "kill":
        phase, sha = rest

        def die(*_):
            os.kill(os.getpid(), signal.SIGKILL)

        if phase == "ruling":
            sdk.write_holding = die
        elif phase == "entering":
            cases._enter_case = die
        hold_trial(Courtroom(), sha, 3, 0)
        die()
    elif command == "finish":
        out = cases.finish_pending()
    elif command == "notes":
        out = {side: [hit.text for hit in memory.recall("STUB speech", [node_set], 10)]
               for side, node_set in cases.NOTES.items()}  # fmt: skip
        out["open"] = [hit.text for hit in memory.recall(
            "STUB speech", [cases.LAW, cases.PRECEDENT, cases.EVIDENCE], 50)]  # fmt: skip
    else:
        out = [case.model_dump() for case in cases.from_graph(memory.graph())]
    print("RESULT " + json.dumps(out))


if __name__ == "__main__":
    main()
