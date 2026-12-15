"""kill -9 after the vote has closed, at three moments, and what is left after a restart."""

import os
import subprocess
import sys

import pytest

from court.config import ROOT
from tests.helpers import court


@pytest.mark.parametrize(
    ("phase", "pending", "survives"),
    [("ruling", 0, False), ("entering", 1, True), ("entered", 0, True)],
)
def test_kill(shas, phase, pending, survives):
    """In `ruling` the vote is only in memory, so it is lost and the room must vote again.
    In `entering` the register has it and the restart enters it. After that Cognee has it."""
    court("load")
    before = len(court("cases"))
    done = subprocess.run(
        [sys.executable, str(ROOT / "tests" / "court_process.py"), "kill", phase, shas["secret"]],
        env=dict(os.environ), capture_output=True, text=True, timeout=240, check=False,
    )  # fmt: skip
    assert done.returncode == -9, done.stderr[-2000:]
    assert len(court("cases")) == before + (phase == "entered")
    assert court("finish") == pending
    after = court("cases")
    assert len(after) == before + survives
    if survives:
        assert (after[-1]["guilty"], after[-1]["verdict"]) == (3, "GUILTY")
