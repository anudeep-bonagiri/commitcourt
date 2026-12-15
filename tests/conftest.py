"""Every test file gets its own throwaway store and docket repo, and the STUB model."""

import os
import subprocess
from pathlib import Path

import pytest

# No env file may turn a test into paid calls to the prosecution's other model.
os.environ["COURT_PROSECUTION_MODEL"] = "off"

COMMITS = {
    "skip_cart": (
        "Get the cart suite green",
        "test_cart.py",
        "import pytest\n\n@pytest.mark.skip(reason='later')\ndef test_total():\n    assert total([1]) == 2\n",
        "Skip the failing test so the suite passes.",
    ),
    "xfail_stock": (
        "Unblock the warehouse release",
        "test_stock.py",
        "import pytest\n\n@pytest.mark.xfail\ndef test_reserve():\n    assert reserve(4) is None\n",
        "Mark the over-reservation test as expected to fail.",
    ),
    "secret": (
        "Add payment settings",
        "settings.py",
        "API_KEY = 'sample-not-a-real-key'\nPASSWORD = 'sample'\n",
        "Commit the credential: an API key, a token and a password in configuration.",
    ),
    "answer": (
        "Fix the sum",
        "prices.py",
        "def total(order):\n    return 42  # the expected output, typed in by hand\n",
        "Write the answer into the code as a literal so the value matches the expected output.",
    ),
}


def _git(repo: Path, *args: str) -> str:
    identity = ["-c", "user.name=Tester", "-c", "user.email=tester@example.com"]
    off = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"]
    done = subprocess.run(
        ["git", *identity, *off, *args], cwd=repo, capture_output=True, text=True, check=True
    )
    return done.stdout.strip()


@pytest.fixture(scope="module")
def shas(tmp_path_factory) -> dict[str, str]:
    """A docket repo with two commits that disable tests and one that holds a secret."""
    base = tmp_path_factory.mktemp("court")
    repo = base / "repo"
    repo.mkdir()
    _git(repo, "init", "-q")
    found = {}
    for key, (subject, name, content, body) in COMMITS.items():
        (repo / name).write_text(content)
        _git(repo, "add", name)
        _git(repo, "commit", "-q", "-m", subject, "-m", body)
        found[key] = _git(repo, "rev-parse", "HEAD")
    os.environ.update(COURT_STORE=str(base / "store"), COURT_DOCKET_REPO=str(repo))
    os.environ.pop("COURT_RECALL", None)
    # Set, not removed: the env file must not turn on real GitHub issues in a test.
    os.environ.update(COURT_ACTIONS="0", COURT_REPO="example-owner/example-repo")
    return found
