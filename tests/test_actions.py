"""Tests for the sentence. Every value is invented and the real `gh` is never called."""

import pytest

from court import actions

REPO = "example-owner/example-repo"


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
