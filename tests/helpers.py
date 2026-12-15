import json
import os
import subprocess
import sys

from court.config import ROOT


def court(*args: str, **env: str):
    """One step of the court in a process of its own, which has exited when this returns."""
    done = subprocess.run(
        [sys.executable, str(ROOT / "tests" / "court_process.py"), *args],
        env={**os.environ, **env}, capture_output=True, text=True, timeout=240, check=False,
    )  # fmt: skip
    lines = [line for line in done.stdout.splitlines() if line.startswith("RESULT ")]
    assert done.returncode == 0 and lines, done.stderr[-3000:]
    return json.loads(lines[-1].removeprefix("RESULT "))
