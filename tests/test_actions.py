"""Tests for the sentence. Every value is invented and the real `gh` is never called."""

import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor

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


class FakeGh:
    """Stands in for `subprocess.run` and keeps the issues it was asked to create."""

    def __init__(self):
        self.issues = []
        self.calls = []
        self.fail = {}  # subcommand -> exception to raise, or (exit code, stderr)

    def __call__(self, args, **options):
        self.calls.append((args, options))
        action = args[2]
        failure = self.fail.get(action)
        if isinstance(failure, BaseException):
            raise failure
        if failure:
            return subprocess.CompletedProcess(args, failure[0], "", failure[1])
        if action == "list":
            return subprocess.CompletedProcess(args, 0, json.dumps(self.issues), "")
        url = f"https://github.test/{REPO}/issues/{len(self.issues) + 1}"
        self.issues.append({"url": url, "body": options["input"]})
        return subprocess.CompletedProcess(args, 0, url + "\n", "")

    def actions(self):
        return [args[2] for args, _ in self.calls]


@pytest.fixture(autouse=True)
def gh(monkeypatch):
    fake = FakeGh()
    monkeypatch.setattr(actions.subprocess, "run", fake)
    return fake


def sentence(**changes):
    return actions.open_issue(**{"verdict": "guilty", "repo": REPO, **CASE, **changes})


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


def test_a_guilty_verdict_opens_one_issue(gh):
    result = sentence()
    assert result.opened
    assert result.url == f"https://github.test/{REPO}/issues/1"
    assert gh.actions() == ["list", "create"]
    args, options = gh.calls[1]
    assert args[args.index("--repo") + 1] == REPO
    assert args[args.index("--body-file") + 1] == "-"
    assert options["input"].splitlines()[-1] == MARKER
    for args, options in gh.calls:
        assert isinstance(args, list)
        assert options["timeout"] > 0
        assert not options.get("shell")


@pytest.mark.parametrize("changes", [{"verdict": "not guilty"}, {"repo": "bad"}, {"repo": None}, {"commit_sha": "--> x"}])
def test_nothing_is_run_when_the_issue_is_not_allowed(gh, changes):
    result = sentence(**changes)
    assert not result.opened and result.reason
    assert gh.calls == []


def test_nothing_is_run_when_the_switch_is_off(gh, monkeypatch):
    monkeypatch.setenv("COURT_ACTIONS", "0")
    assert "COURT_ACTIONS" in sentence().reason
    assert gh.calls == []


def test_the_repo_can_come_from_the_environment(gh, monkeypatch):
    monkeypatch.setenv("COURT_REPO", "env-owner/env-repo")
    assert sentence(repo=None).opened
    assert "env-owner/env-repo" in gh.calls[0][0]


def test_the_same_case_never_opens_a_second_issue(gh):
    first = sentence()
    again = sentence(commit_sha=CASE["commit_sha"][:7].upper(), holding="Reworded.")
    assert not again.opened
    assert again.url == first.url
    assert len(gh.issues) == 1


def test_simultaneous_calls_open_one_issue(gh):
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(lambda _: sentence(), range(8)))
    assert sum(r.opened for r in results) == 1
    assert len(gh.issues) == 1


def test_another_case_or_another_commit_gets_its_own_issue(gh):
    assert sentence().opened
    assert sentence(case_number=9002).opened
    assert sentence(commit_sha="fedcba9876543210").opened


def test_a_marker_quoted_inside_a_line_is_not_a_match(gh):
    gh.issues.append({"url": "https://github.test/x/y/issues/1", "body": f"I saw {MARKER} somewhere"})
    assert sentence().opened


def test_windows_line_endings_still_match(gh):
    gh.issues.append({"url": "https://github.test/x/y/issues/1", "body": f"text\r\n{MARKER}\r\n"})
    assert not sentence().opened


def test_only_our_own_issues_in_any_state_are_checked(gh):
    sentence()
    args = gh.calls[0][0]
    assert args[args.index("--author") + 1] == "@me"
    assert args[args.index("--state") + 1] == "all"


def test_a_full_page_of_issues_is_not_taken_as_proof_of_no_duplicate(gh, monkeypatch):
    monkeypatch.setattr(actions, "SEARCH_LIMIT", 1)
    gh.issues.append({"url": "https://github.test/x/y/issues/1", "body": ""})
    assert "duplicate" in sentence().reason
    assert gh.actions() == ["list"]


@pytest.mark.parametrize("step", ["list", "create"])
@pytest.mark.parametrize(
    ("failure", "reason"),
    [
        (FileNotFoundError("gh"), "not installed"),
        (subprocess.TimeoutExpired("gh", 1), "did not answer"),
        ((4, "To get started with GitHub CLI, please run:  gh auth login"), "not signed in"),
        ((1, "HTTP 500: invented outage"), "invented outage"),
        ((1, ""), "exit code 1"),
        (PermissionError("invented"), "PermissionError"),
    ],
)
def test_a_failure_is_a_reason_and_not_an_exception(gh, step, failure, reason):
    gh.fail[step] = failure
    result = sentence()
    assert not result.opened
    assert reason in result.reason
    assert gh.issues == []


def test_a_retry_after_a_failure_opens_the_issue(gh):
    gh.fail["create"] = (1, "HTTP 500")
    assert not sentence().opened
    gh.fail.clear()
    assert sentence().opened


def test_bad_input_types_are_a_reason_and_not_an_exception(gh):
    for changes in ({"verdict": None}, {"case_number": "x"}, {"precedents": None}, {"commit_sha": None}):
        result = sentence(**changes)
        assert not result.opened and result.reason
    assert gh.calls == []


def test_unusual_characters_reach_gh_as_valid_text(gh):
    assert sentence(holding="bad \ud800 surrogate \x00 nul", statute="nul \x00").opened
    args, options = gh.calls[1]
    assert "\x00" not in "".join(args) + options["input"]
    options["input"].encode("utf-8")


def test_a_timeout_while_creating_admits_the_issue_may_exist(gh):
    gh.fail["create"] = subprocess.TimeoutExpired("gh", 1)
    assert "may still have been opened" in sentence().reason
    gh.fail = {"list": subprocess.TimeoutExpired("gh", 1)}
    assert "may still" not in sentence().reason
