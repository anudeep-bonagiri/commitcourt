"""The docket: a repo's commits and their Entire checkpoints. Plain git and entire, no LLM."""

import os
import re
import subprocess
from pathlib import Path

from pydantic import BaseModel

from court.config import ROOT
from court.errors import BadRequest, CourtError, NotFound

SHA = re.compile(r"[0-9a-f]{7,40}")
CHECKPOINT = re.compile(r"[0-9A-Za-z]{12,26}")
TIMEOUT_SECONDS = 20
LOG_FORMAT = "%H%x1f%s%x1f%an%x1f%aI%x1f%(trailers:key=Entire-Checkpoint,valueonly)%x1e"
DIFF_LIMIT = 5000
PROMPT_LIMIT = 1500
CUT = "[The court cut "


class Commit(BaseModel):
    sha: str
    subject: str
    author: str
    date: str
    checkpoint_id: str | None = None


def repo() -> Path:
    return Path(os.environ.get("COURT_DOCKET_REPO") or ROOT).resolve()


def _run(*args: str) -> str:
    try:
        done = subprocess.run(
            args,
            cwd=repo(),
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
    except FileNotFoundError:
        raise CourtError(f"{args[0]} is not installed or the docket repo is missing.") from None
    except subprocess.TimeoutExpired:
        raise CourtError(f"{args[0]} did not answer in {TIMEOUT_SECONDS} seconds.") from None
    if done.returncode:
        raise CourtError(f"{args[0]} {args[1]} failed: {done.stderr.strip()[:200]}")
    return done.stdout


def commits(limit: int = 50) -> list[Commit]:
    found = []
    for record in _run("git", "log", f"-n{int(limit)}", f"--format={LOG_FORMAT}").split("\x1e"):
        if not record.strip():
            continue
        sha, subject, author, date, trailer = record.strip("\n").split("\x1f")
        ids = [line for line in trailer.split() if CHECKPOINT.fullmatch(line)]
        found.append(
            Commit(
                sha=sha,
                subject=subject,
                author=author,
                date=date,
                checkpoint_id=ids[-1] if ids else None,
            )
        )
    return found


def find(sha: str) -> Commit:
    if not SHA.fullmatch(sha):
        raise BadRequest("That is not a commit hash.")
    matches = [commit for commit in commits() if commit.sha.startswith(sha)]
    if len(matches) != 1:
        raise NotFound("That commit is not on the docket.")
    return matches[0]


def _clip(text: str, limit: int, what: str) -> str:
    """A long text is cut, and says so before its first line and after its last one."""
    if len(text) <= limit:
        return text
    note = f"{CUT}{what} short: only the first {limit} of {len(text)} characters are here.]"
    return f"{note}\n{text[:limit]}\n{note}"


def diff(commit: Commit) -> str:
    """The stat and the patch. The repo's own diff drivers are not run."""
    shown = _run(
        "git", "show", "--no-ext-diff", "--no-textconv", "--no-color",
        "--format=%b", "--stat", "--patch", commit.sha,
    )  # fmt: skip
    return _clip(shown.strip(), DIFF_LIMIT, "the diff")


def checkpoint_prompt(commit: Commit) -> str | None:
    """What the author asked the agent for: the user turns of the checkpoint's transcript."""
    if not commit.checkpoint_id:
        return None
    try:
        shown = _run("entire", "checkpoint", "explain", "--checkpoint", commit.checkpoint_id)
    except CourtError:
        return None
    transcript = shown.partition("Transcript (checkpoint scope)")[2]
    turns = re.findall(r"^\[User\] (.*?)(?=^\[\w+\] |\Z)", transcript, re.M | re.S)
    asked = "\n".join(turn.strip() for turn in turns)
    return _clip(asked, PROMPT_LIMIT, "the prompt") if asked else None
