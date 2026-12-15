"""The sentence: a guilty verdict opens one real GitHub issue.

`open_issue` is the only entry point. It reports what happened in an `IssueResult` and does not
raise, because the room has already decided and a GitHub problem must not disturb the ruling.
"""

import os
import re

from pydantic import BaseModel

REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}")


class IssueResult(BaseModel):
    """`opened` is true only when this call created the issue. `url` is also set for an earlier one."""

    opened: bool
    reason: str
    url: str | None = None


def _blocked(verdict: str, repo: str) -> str | None:
    """Why no issue may be opened, or None when the sentence should be carried out."""
    if verdict.strip().lower() != "guilty":
        return "The verdict is not guilty, so there is no sentence to carry out."
    if os.environ.get("COURT_ACTIONS") != "1":
        return "Court actions are off. Set COURT_ACTIONS=1 to open issues."
    if not repo:
        return "No target repository. Pass repo or set COURT_REPO to owner/name."
    if not REPO.fullmatch(repo):
        return "The target repository is not in the form owner/name."
    return None
