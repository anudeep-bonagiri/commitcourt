"""Memory survives a restart, also when the restart hits in the middle of a write."""

import os
import subprocess
import sys

from court.config import ROOT
from tests.helpers import court


def test_a_verdict_survives_the_process(shas):
    court("load")
    ruling = court("try", shas["skip_cart"], "3", "1")["ruling"]
    assert ruling in court("cases")


def test_a_verdict_cut_off_by_a_crash_is_entered_later(shas):
    done = subprocess.run(
        [sys.executable, str(ROOT / "tests" / "court_process.py"), "crash", shas["secret"]],
        env=dict(os.environ), capture_output=True, text=True, timeout=240, check=False,
    )  # fmt: skip
    assert done.returncode == 9, done.stderr[-2000:]
    assert shas["secret"] not in str(court("cases"))
    before = len(court("cases"))
    assert court("finish") == 1
    after = court("cases")
    assert len(after) == before + 1
    assert (after[-1]["guilty"], after[-1]["verdict"]) == (3, "GUILTY")
    assert court("finish") == 0


def test_loading_again_keeps_the_links(shas):
    assert set(court("load").values()) == {0}
    assert court("try", shas["xfail_stock"])["decided_by"] == "precedent"
