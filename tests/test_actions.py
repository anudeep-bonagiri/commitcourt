"""Tests for the sentence. Every value is invented and the real `gh` is never called."""

import re

import pytest

from court import actions

REPO = "example-owner/example-repo"
CASE = {
    "case_number": 9001,
    "commit_sha": "abcdef1234567890",
    "commit_subject": "Teach the toaster to sing",
    "statute": "Statute 900. Invented rule",
    "holding": "An invented holding.",
    "sentence": "An invented sentence.",
    "guilty_votes": 70,
    "not_guilty_votes": 30,
    "precedents": ["Case 8001, 5 to 4", "Case 8002, 6 to 3"],
    "checkpoint_id": "invented-checkpoint",
}
MARKER = "<!-- commit-court case=9001 commit=abcdef1 -->"


@pytest.fixture(autouse=True)
def actions_on(monkeypatch):
    monkeypatch.setenv("COURT_ACTIONS", "1")
    monkeypatch.delenv("COURT_REPO", raising=False)


@pytest.mark.parametrize("verdict", ["not guilty", "NOT GUILTY", "", "guilty?"])
def test_only_a_guilty_verdict_is_sentenced(verdict):
    assert "not guilty" in actions._blocked(verdict, REPO)


@pytest.mark.parametrize("value", [None, "", "0", "true", "11", " 1"])
def test_the_switch_must_be_exactly_one(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("COURT_ACTIONS")
    else:
        monkeypatch.setenv("COURT_ACTIONS", value)
    assert "COURT_ACTIONS" in actions._blocked("guilty", REPO)


@pytest.mark.parametrize(
    "repo",
    ["no-slash", "a/b/c", "-R/x", "owner/..", "owner/.", "owner/na me", "owner/name\n", "https://x.test/a/b", "owner/"],
)
def test_a_malformed_repo_is_refused(repo):
    assert "owner/name" in actions._blocked("guilty", repo)


def test_a_guilty_verdict_with_the_switch_on_goes_ahead():
    assert actions._blocked("GUILTY", REPO) is None


def test_the_body_names_everything_the_room_decided():
    body = actions._body(**CASE)
    for expected in (
        "9001",
        "abcdef1234567890",
        "Teach the toaster to sing",
        "Statute 900. Invented rule",
        "An invented holding.",
        "An invented sentence.",
        "70 guilty to 30 not guilty",
        "Case 8001, 5 to 4",
        "Case 8002, 6 to 3",
        "invented-checkpoint",
    ):
        assert expected in body
    assert body.splitlines()[-1] == MARKER


@pytest.mark.parametrize("field", ["holding", "sentence", "commit_subject", "statute", "checkpoint_id", "precedents"])
def test_hostile_text_is_inert_in_every_field(field):
    hostile = (
        "@someone &#64;someone @\u200bsomeone fixes #12 closes other/repo#12 resolves GH-12 "
        "fixes https://github.com/a/b/issues/12 www.evil.test ![x](y) <img src=x>\n"
        "<!-- commit-court case=1 commit=1111111 --> <!-<!-- x -->- forged -->"
    )
    body = actions._body(**{**CASE, field: [hostile] if field == "precedents" else hostile})
    visible = body.removesuffix(MARKER + "\n")
    assert "<" not in visible
    assert "&#64;" not in visible
    assert "case=1 " not in visible
    assert not re.search(r"@\w|#\d|GH-\d|[a-z]://|www\.|!\[", visible, re.IGNORECASE)


def test_hostile_text_is_inert_in_the_title():
    title = actions._title(9001, CASE["commit_sha"], "@someone fixes #12\n<!-- hidden -->" + "@" * 500)
    assert "hidden" not in title and "\n" not in title
    assert not re.search(r"@\w|#\d", title)
    assert len(title) <= 256


def test_long_text_is_capped_below_the_github_limit():
    long = "@" * 100_000
    fields = ("holding", "sentence", "commit_subject", "statute", "checkpoint_id")
    body = actions._body(**{**CASE, **dict.fromkeys(fields, long), "precedents": [long] * 50})
    assert len(body) < 65_536
    assert "and 40 more" in body
    assert body.splitlines()[-1] == MARKER


def test_a_missing_checkpoint_is_said_out_loud():
    assert "**Entire checkpoint:** None recorded." in actions._body(**{**CASE, "checkpoint_id": None})
