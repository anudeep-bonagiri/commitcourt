"""The courtroom alone, with a STUB for memory and model: what a trial does when they fail."""

import threading
import time
from types import SimpleNamespace
from uuid import uuid4

import pytest

from court import cases, memory, precedent, sdk, trial
from court.cases import Case, Issue
from court.docket import Commit
from court.errors import Conflict, MemoryUnavailable

COMMIT = Commit(sha="a" * 40, subject="STUB", author="STUB", date="2026-12-15")
SPEECH = sdk.Speech(text="STUB", citations=[])


def a_case(number=1, **changes) -> Case:
    return Case(**{
        "number": number, "name": "STUB", "title": "STUB", "statute": "STUB", "guilty": 1,
        "not_guilty": 0, "verdict": "GUILTY", "holding": "STUB", "sentence": "STUB",
        "source": "room", "status": "entering", "decided_by": "room", **changes,
    })  # fmt: skip


@pytest.fixture
def room(monkeypatch):
    numbers = iter(range(1, 100))
    charged = SimpleNamespace(statute="STUB", facts="STUB")
    monkeypatch.setattr(sdk, "arraign", lambda sha: COMMIT)
    monkeypatch.setattr(sdk, "charge", lambda commit: charged)
    monkeypatch.setattr(sdk, "argue", lambda *_: SPEECH)
    monkeypatch.setattr(sdk, "instruct", lambda *_: SPEECH)
    monkeypatch.setattr(sdk, "write_holding", lambda *_: sdk.Holding(holding="H", sentence="S"))
    monkeypatch.setattr(precedent, "check", lambda *_: None)
    monkeypatch.setattr(cases, "next_number", lambda: next(numbers))
    monkeypatch.setattr(cases, "file_verdict", lambda *_: None)
    monkeypatch.setattr(cases, "get", lambda number: None)
    monkeypatch.setattr(cases, "record_issue", lambda *_: None)
    monkeypatch.setattr(trial, "carry_out_sentence", lambda t: Issue(opened=False, reason="STUB"))
    return trial.Courtroom()


def until(condition):
    for _ in range(200):
        if condition():
            return
        time.sleep(0.01)
    raise AssertionError("it never happened")


def to_vote(room):
    room.arraign(COMMIT)
    until(lambda: room.trial().phase == "voting")


def convict(room):
    to_vote(room)
    room.vote(uuid4(), True)
    room.close()


def test_a_recall_timeout_after_the_vote_does_not_lose_the_verdict(room, monkeypatch):
    def timeout(*_):
        raise MemoryUnavailable("STUB timeout")

    monkeypatch.setattr(sdk, "write_holding", timeout)
    convict(room)
    until(lambda: room.trial().phase in trial.DONE)
    assert room.trial().phase == "closed", room.trial().error
    assert room.trial().ruling.verdict == "GUILTY"
    assert room.trial().ruling.sentence == "No sentence was written."


def test_no_new_trial_while_a_verdict_from_before_the_restart_is_entered(room, monkeypatch):
    gate = threading.Event()
    monkeypatch.setattr(cases, "pending", lambda: [a_case()])
    monkeypatch.setattr(cases, "finish_pending", gate.wait)
    assert room.expect_pending() == 1
    with pytest.raises(Conflict, match="still being entered"):
        room.arraign(COMMIT)
    replay = threading.Thread(target=room.finish_pending)
    replay.start()
    with pytest.raises(Conflict, match="still being entered"):
        room.arraign(COMMIT)
    gate.set()
    replay.join()
    to_vote(room)


def test_a_failed_replay_does_not_block_the_court_for_good(room, monkeypatch):
    def broken():
        raise ValueError("STUB")

    monkeypatch.setattr(cases, "pending", lambda: [a_case()])
    monkeypatch.setattr(cases, "finish_pending", broken)
    room.expect_pending()
    with pytest.raises(ValueError):
        room.finish_pending()
    to_vote(room)


def test_a_vote_nobody_cast_cannot_be_closed(room):
    to_vote(room)
    with pytest.raises(Conflict, match="Nobody has voted"):
        room.close()
    assert room.trial().phase == "voting"
    room.vote(uuid4(), False)
    assert room.close().phase == "ruling"


def test_a_slow_issue_lands_on_its_own_trial(room, monkeypatch):
    gate, kept = threading.Event(), []

    def slow(finished):
        gate.wait()
        return Issue(opened=True, url="https://github.test/1", reason=finished.id)

    monkeypatch.setattr(trial, "carry_out_sentence", slow)
    monkeypatch.setattr(cases, "record_issue", lambda number, issue: kept.append((number, issue)))
    convict(room)
    until(lambda: room.trial().phase == "closed")
    first = room.trial()
    to_vote(room)
    gate.set()
    until(lambda: kept)
    time.sleep(0.05)
    assert [(number, issue.reason) for number, issue in kept] == [(first.ruling.number, first.id)]
    second = room.trial()
    assert second.id != first.id and (second.phase, second.issue) == ("voting", None)


def test_a_case_that_does_not_say_who_decided_it_is_never_followed():
    record = a_case(status="entered").model_dump(exclude={"status", "issue"})
    node = {**record, "kind": "Case"}
    unmarked = {k: v for k, v in node.items() if k != "decided_by"}
    with pytest.raises(ValueError, match="decided_by"):
        Case(**unmarked, status="entered")
    statute = cases.statute_node("STUB").id
    links = [("marked", "charged_under", statute), ("unmarked", "charged_under", statute)]
    for name, found in (("marked", [1]), ("unmarked", [])):
        view = memory.GraphView({name: {"marked": node, "unmarked": unmarked}[name]}, links)
        assert [case.number for case in cases.from_graph(view)] == found
