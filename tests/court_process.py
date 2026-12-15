"""Run one step of the court in its own process, with the STUB model. Prints JSON.

Usage: court_process.py load | try SHA [GUILTY NOT_GUILTY] | cases
"""

import json
import sys
import time
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from court import cases, docket, memory  # noqa: E402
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
    return trial


def main() -> None:
    stub_model.install()
    command, *rest = sys.argv[1:]
    if command == "load":
        out = cases.load()
    elif command == "try":
        votes = [int(value) for value in rest[1:]]
        out = hold_trial(Courtroom(), rest[0], *votes).model_dump()
    else:
        out = [case.model_dump() for case in cases.from_graph(memory.graph())]
    print("RESULT " + json.dumps(out))


if __name__ == "__main__":
    main()
