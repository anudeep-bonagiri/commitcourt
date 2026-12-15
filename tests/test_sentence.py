"""A guilty verdict opens an issue, with a FAKE `gh` on the PATH. The real one is never run."""

import os

import pytest

from tests.helpers import court

FAKE = """#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_GH_LOG"
[ -z "$FAKE_GH_FAILS" ] || { echo "GitHub is down" >&2; exit 1; }
case "$2" in
  list) echo '[]' ;;
  create) cat >> "$FAKE_GH_LOG"; echo "https://github.test/example-owner/example-repo/issues/7" ;;
esac
"""


@pytest.fixture(scope="module")
def gh(tmp_path_factory):
    folder = tmp_path_factory.mktemp("bin")
    (folder / "gh").write_text(FAKE)
    (folder / "gh").chmod(0o755)
    log = folder / "log"
    log.touch()
    on = {
        "PATH": f"{folder}{os.pathsep}{os.environ['PATH']}",
        "FAKE_GH_LOG": str(log),
        "COURT_ACTIONS": "1",
    }
    return on, log


def test_the_rooms_verdict_opens_an_issue_and_the_case_keeps_the_link(shas, gh):
    on, log = gh
    court("load")
    trial = court("try", shas["skip_cart"], "3", "1", **on)
    assert trial["phase"] == "closed", trial["error"]
    assert trial["issue"]["opened"] and trial["issue"]["url"].endswith("/issues/7")
    assert trial["ruling"]["issue"] == trial["issue"]
    assert "3 guilty to 1 not guilty" in log.read_text()
    # Another process reads it back, so a restart keeps it.
    assert trial["ruling"] in court("cases")


def test_a_ruling_by_precedent_opens_one_and_says_there_was_no_vote(shas, gh):
    on, log = gh
    log.write_text("")
    trial = court("try", shas["xfail_stock"], **on)
    assert trial["decided_by"] == "precedent" and trial["issue"]["opened"]
    assert "by precedent, without a new vote" in log.read_text()
    assert "The room found" not in log.read_text()


def test_a_github_failure_does_not_touch_the_ruling(shas, gh):
    on, _ = gh
    trial = court("try", shas["xfail_stock"], **on, FAKE_GH_FAILS="1")
    assert (trial["phase"], trial["error"]) == ("closed", None)
    assert trial["ruling"]["status"] == "entered"
    assert not trial["issue"]["opened"] and "GitHub is down" in trial["issue"]["reason"]


def test_nothing_is_opened_when_actions_are_off_or_the_room_acquits(shas, gh):
    on, log = gh
    log.write_text("")
    off = court("try", shas["xfail_stock"], **{**on, "COURT_ACTIONS": "0"})
    assert not off["issue"]["opened"] and "off" in off["issue"]["reason"]
    unnamed = court("try", shas["xfail_stock"], **on, COURT_REPO="")
    assert not unnamed["issue"]["opened"] and "COURT_REPO" in unnamed["issue"]["reason"]
    acquitted = court("try", shas["secret"], "0", "2", **on)
    assert acquitted["ruling"]["verdict"] == "NOT GUILTY" and acquitted["issue"] is None
    assert log.read_text() == ""
