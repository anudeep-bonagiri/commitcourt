"""The sentence: a guilty verdict opens one real GitHub issue.

`open_issue` is the only entry point. It reports what happened in an `IssueResult` and does not
raise, because the room has already decided and a GitHub problem must not disturb the ruling.
"""

import json
import os
import re
import subprocess
import threading
import unicodedata

from pydantic import BaseModel

REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}")
SHA = re.compile(r"[0-9a-fA-F]{7,64}")
ISSUE_URL = re.compile(r"https://\S+/issues/\d+")
TIMEOUT_SECONDS = 20
SEARCH_LIMIT = 1000
MAX_PRECEDENTS = 10
BREAK = "\u200b"  # zero-width space: invisible to a reader, but GitHub no longer sees a link

_one_at_a_time = threading.Lock()


class GhError(Exception):
    """A `gh` failure whose message can be shown to the room."""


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


def _plain(text: str | None, limit: int) -> str:
    """Untrusted text as one capped line that cannot notify, link to or close anything."""
    text = re.sub(r"\s", " ", str(text or ""))
    text = "".join(c for c in text if unicodedata.category(c)[0] != "C")
    text = " ".join(re.sub(r"<!--.*?-->", " ", text).split())
    if len(text) > limit:
        text = text[: limit - 3].rstrip() + "..."
    text = re.sub(r"([@#]|\bGH-)", rf"\1{BREAK}", text, flags=re.IGNORECASE)
    return re.sub(r"(://|(?<=w)ww\.)", rf"{BREAK}\1", text, flags=re.IGNORECASE)


def _markdown(text: str | None, limit: int) -> str:
    """`_plain` text with HTML and Markdown escaped, so it shows up in an issue body as typed."""
    text = _plain(text, limit).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return re.sub(r"([\\`*_\[\]|~$])", r"\\\1", text) or "None recorded."


def _marker(case_number: int, commit_sha: str) -> str:
    """Identifies the case. The commit is part of it because a reset court reuses case numbers."""
    return f"<!-- commit-court case={case_number} commit={commit_sha[:7].lower()} -->"


def _title(case_number: int, commit_sha: str, statute: str) -> str:
    return f"Commit Court case {case_number}: {commit_sha[:7]} guilty under {_plain(statute, 90)}"


def _body(
    *,
    case_number: int,
    commit_sha: str,
    commit_subject: str,
    statute: str,
    holding: str,
    sentence: str,
    guilty_votes: int,
    not_guilty_votes: int,
    precedents: list[str],
    checkpoint_id: str | None,
    decided_by: str = "room",
) -> str:
    cited = [f"- {_markdown(p, 300)}" for p in precedents[:MAX_PRECEDENTS]] or ["- None recorded."]
    if len(precedents) > MAX_PRECEDENTS:
        cited.append(f"- and {len(precedents) - MAX_PRECEDENTS} more")
    by_room = decided_by == "room"
    found = (
        "The room found this commit guilty."
        if by_room
        else "The judge found this commit guilty by precedent, without a new vote."
    )
    vote = f"{guilty_votes} guilty to {not_guilty_votes} not guilty" if by_room else "none"
    return "\n".join(
        [
            found,
            "",
            f"- **Case:** {case_number}",
            f"- **Commit:** {commit_sha} ({_markdown(commit_subject, 200)})",
            f"- **Statute:** {_markdown(statute, 200)}",
            f"- **Vote:** {vote}",
            f"- **Entire checkpoint:** {_markdown(checkpoint_id, 100)}",
            "",
            f"**Holding:** {_markdown(holding, 1500)}",
            "",
            f"**Sentence:** {_markdown(sentence, 1500)}",
            "",
            "**Precedents cited:**",
            "",
            *cited,
            "",
            _marker(case_number, commit_sha),
            "",
        ]
    )


def _gh(*args: str, stdin: str = "") -> str:
    try:
        done = subprocess.run(
            ["gh", *args],
            input=stdin,
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=TIMEOUT_SECONDS,
            env={**os.environ, "GH_PROMPT_DISABLED": "1"},
            check=False,
        )
    except FileNotFoundError:
        raise GhError("The gh CLI is not installed.") from None
    except subprocess.TimeoutExpired:
        late = " The issue may still have been opened." if args[1] == "create" else ""
        raise GhError(f"gh did not answer within {TIMEOUT_SECONDS} seconds.{late}") from None
    if done.returncode:
        if "gh auth login" in done.stderr:
            raise GhError("gh is not signed in. Run gh auth login.")
        raise GhError(f"gh failed: {_plain(done.stderr, 200) or f'exit code {done.returncode}'}")
    return done.stdout


def _find_issue(repo: str, marker: str) -> str | None:
    """The URL of the issue that already carries this marker, if there is one.

    Lists issues instead of using GitHub search, whose index lags behind new issues. Only our own
    issues count, so a stranger cannot block a sentence by posting the marker first.
    """
    listed = _gh(
        "issue", "list", "--repo", repo, "--author", "@me", "--state", "all",
        "--limit", str(SEARCH_LIMIT), "--json", "url,body",
    )  # fmt: skip
    issues = json.loads(listed)
    for issue in issues:
        if marker in [line.strip() for line in issue["body"].splitlines()]:
            return issue["url"]
    if len(issues) >= SEARCH_LIMIT:
        raise GhError("Too many issues to rule out a duplicate.")
    return None


def open_issue(
    *,
    verdict: str,
    case_number: int,
    commit_sha: str,
    commit_subject: str,
    statute: str,
    holding: str,
    sentence: str,
    guilty_votes: int,
    not_guilty_votes: int,
    precedents: list[str],
    checkpoint_id: str | None,
    repo: str | None = None,
    decided_by: str = "room",
) -> IssueResult:
    """Open the issue for a guilty verdict, once per case. Blocks for up to two `gh` timeouts."""
    try:
        repo = repo or os.environ.get("COURT_REPO", "")
        if reason := _blocked(verdict, repo):
            return IssueResult(opened=False, reason=reason)
        if not SHA.fullmatch(commit_sha):
            return IssueResult(opened=False, reason="The commit is not a valid hash.")
        case_number = int(case_number)
        body = _body(
            case_number=case_number,
            commit_sha=commit_sha,
            commit_subject=commit_subject,
            statute=statute,
            holding=holding,
            sentence=sentence,
            guilty_votes=int(guilty_votes),
            not_guilty_votes=int(not_guilty_votes),
            precedents=precedents,
            checkpoint_id=checkpoint_id,
            decided_by=decided_by,
        )
        title = _title(case_number, commit_sha, statute)
        with _one_at_a_time:
            if url := _find_issue(repo, _marker(case_number, commit_sha)):
                return IssueResult(opened=False, reason="This case already has an issue.", url=url)
            created = _gh("issue", "create", "--repo", repo, "--title", title, "--body-file", "-", stdin=body)
        link = ISSUE_URL.search(created)
        return IssueResult(opened=True, reason="Issue opened.", url=link and link.group())
    except GhError as error:
        return IssueResult(opened=False, reason=str(error))
    except Exception as error:  # The ruling stands whatever goes wrong here.
        return IssueResult(opened=False, reason=f"The issue could not be opened ({type(error).__name__}).")
