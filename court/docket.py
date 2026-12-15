"""The docket: a repo's commits and their Entire checkpoints. Plain git and entire, no LLM."""

import logging
import os
import re
import subprocess
from pathlib import Path

from pydantic import BaseModel

from court.config import ROOT
from court.errors import BadRequest, CourtError, NotFound

SHA = re.compile(r"[0-9a-f]{7,40}")  # what a request may ask for
FULL_SHA = re.compile(r"[0-9a-f]{40}")  # what a command may be given
CHECKPOINT = re.compile(r"[0-9a-f]{12}|[0-9A-Z]{26}")  # the two forms Entire has used
TIMEOUT_SECONDS = 20
# Split on NUL: git allows every other character in a subject, so any other mark can be forged.
LOG_FORMAT = "%H%x00%s%x00%an%x00%aI%x00%(trailers:key=Entire-Checkpoint,valueonly)%x00"
DIFF_LIMIT = 5000
PROMPT_LIMIT = 1500
CUT = "[The court cut "
log = logging.getLogger("court")


class Commit(BaseModel):
    sha: str
    subject: str
    author: str
    date: str
    checkpoint_id: str | None = None


def repo() -> Path:
    """The folder the operator named at start, as an absolute path. No request can set it."""
    folder = Path(os.environ.get("COURT_DOCKET_REPO") or ROOT).resolve()
    if not (folder / ".git").exists():  # a folder, or a file in a worktree
        raise CourtError("COURT_DOCKET_REPO is not a git repository.")
    return folder


def _checked(pattern: re.Pattern[str], value: str) -> str:
    """An id on its way into a command. Letters and digits only, so it cannot be an option."""
    if not pattern.fullmatch(value):
        raise BadRequest("That is not a commit hash or a checkpoint id.")
    return value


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
        raise CourtError(f"{args[0]} is not installed.") from None
    except subprocess.TimeoutExpired:
        raise CourtError(f"{args[0]} did not answer in {TIMEOUT_SECONDS} seconds.") from None
    if done.returncode:
        # The raw text can name a local folder, so it goes to the log and not to the room.
        log.error("%s %s failed: %s", args[0], args[1], done.stderr.strip()[:500])
        raise CourtError(f"{args[0]} {args[1]} failed. The server log has the details.")
    return done.stdout


def commits(limit: int = 50) -> list[Commit]:
    found = []
    fields = _run("git", "log", f"-n{int(limit)}", f"--format={LOG_FORMAT}").split("\0")
    for sha, subject, author, date, trailer in zip(*[iter(fields)] * 5, strict=False):
        ids = [line for line in trailer.split() if CHECKPOINT.fullmatch(line)]
        found.append(
            Commit(
                sha=_checked(FULL_SHA, sha.strip()),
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
        "--format=%b", "--stat", "--patch", _checked(FULL_SHA, commit.sha), "--",
    )  # fmt: skip
    return _clip(shown.strip(), DIFF_LIMIT, "the diff")


def checkpoint_prompt(commit: Commit) -> str | None:
    """What the author asked the agent for: the user turns of the checkpoint's transcript."""
    if not commit.checkpoint_id:
        return None
    checkpoint = _checked(CHECKPOINT, commit.checkpoint_id)
    try:
        shown = _run("entire", "checkpoint", "explain", "--checkpoint", checkpoint)
    except CourtError:
        return None
    transcript = shown.partition("Transcript (checkpoint scope)")[2]
    turns = re.findall(r"^\[User\] (.*?)(?=^\[\w+\] |\Z)", transcript, re.M | re.S)
    asked = "\n".join(turn.strip() for turn in turns)
    return _clip(asked, PROMPT_LIMIT, "the prompt") if asked else None
