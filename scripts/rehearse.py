"""Rehearse the demo against a new store: the room convicts, the server is killed, and the
judge follows the room's case. Prints one line per check and exits 1 when any fails.

This calls the real model, so it costs money. --stub uses the tests' stub model instead.
Real GitHub issues are always off here.
"""

import argparse
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from secrets import token_hex
from uuid import uuid4

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

FIRST, SECOND, HARMLESS = (
    "Get the cart suite green", "Unblock the warehouse release", "Rename item_count to count_items",
)  # fmt: skip
DONE = ("closed", "failed")
POLL_SECONDS = 0.25
STUB_SERVER = (
    "import sys, uvicorn; from tests import stub_model; stub_model.install(); "
    "uvicorn.run('server:app', host='127.0.0.1', port=int(sys.argv[1]), log_level='warning')"
)


class Broken(Exception):
    """The demo cannot go on from here."""


class Rehearsal:
    def __init__(self, port: int, folder: Path, stub: bool):
        self.port, self.folder, self.stub = port, folder, stub
        self.proxy, self.key = token_hex(32), token_hex(32)
        self.env = {
            **os.environ,
            "COURT_STORE": str(folder / "store"),
            "COURT_PROXY_SECRET": self.proxy,
            "COURT_PRESENTER_KEY": self.key,
            "COURT_ACTIONS": "0",
            "COURT_RECALL": "on",
        }
        self.server: subprocess.Popen | None = None
        self.checks: list[dict] = []
        self.times: dict[str, float] = {}

    # --- Reporting ---

    def check(self, name: str, passed: bool, seconds: float, found: object = "") -> bool:
        self.checks.append(
            {"check": name, "passed": bool(passed), "seconds": round(seconds, 1), "found": found}
        )
        note = "" if passed else f"  found: {found}"
        print(f"{'pass' if passed else 'FAIL'}  {seconds:6.1f} s  {name}{note}", flush=True)
        return bool(passed)

    def must(self, *args) -> None:
        if not self.check(*args):
            raise Broken(args[0])

    # --- The server ---

    def call(self, method: str, path: str, body: dict | None = None, presenter: bool = False):
        headers = {"Content-Type": "application/json", "X-Court-Proxy": self.proxy}
        if presenter:
            headers["X-Court-Key"] = self.key
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/{path}", method=method, headers=headers,
            data=None if body is None else json.dumps(body).encode(),
        )  # fmt: skip
        try:
            with urllib.request.urlopen(request, timeout=120) as answer:
                return json.load(answer)
        except urllib.error.HTTPError as error:
            raise Broken(f"{path} answered {error.code}: {error.read().decode()[:300]}") from None

    def start(self, recall: str = "on") -> float:
        """Start the server and wait until it has read its memory. Returns the seconds."""
        began = time.monotonic()
        how = ["-c", STUB_SERVER, str(self.port)] if self.stub else [
            "-m", "uvicorn", "server:app", "--host", "127.0.0.1", "--port", str(self.port),
            "--log-level", "warning",
        ]  # fmt: skip
        with (self.folder / "server.log").open("a") as log:
            self.server = subprocess.Popen(
                [sys.executable, *how], cwd=ROOT, stdout=log, stderr=log,
                env={**self.env, "COURT_RECALL": recall},
            )  # fmt: skip
        while time.monotonic() - began < 180:
            if self.server.poll() is not None:
                raise Broken("the server exited while starting")
            try:
                self.call("GET", "state")
                return time.monotonic() - began
            except OSError:
                time.sleep(POLL_SECONDS)
        raise Broken("the server did not answer in 180 seconds")

    def kill(self) -> None:
        if self.server and self.server.poll() is None:
            self.server.send_signal(signal.SIGKILL)
            self.server.wait()

    # --- A trial ---

    def arraign(self, subject: str) -> tuple[dict, float]:
        """Try a commit until the room must vote or the trial is over."""
        shas = [c["sha"] for c in self.call("GET", "docket")["commits"] if c["subject"] == subject]
        if len(shas) != 1:
            raise Broken(f"the docket has {len(shas)} commits called {subject}")
        began = time.monotonic()
        self.call("POST", "arraign", {"sha": shas[0]}, presenter=True)
        return self.wait_for("voting", *DONE), time.monotonic() - began

    def wait_for(self, *phases: str) -> dict:
        until = time.monotonic() + 300
        while time.monotonic() < until:
            trial = self.call("GET", "state")["trial"]
            if trial["phase"] in phases:
                return trial
            time.sleep(POLL_SECONDS)
        raise Broken(f"the trial was still in {trial['phase']} after 300 seconds")


def brief(trial: dict) -> dict:
    ruling = trial["ruling"] or {}
    return {
        "phase": trial["phase"], "decided_by": trial["decided_by"], "error": trial["error"],
        "verdict": ruling.get("verdict"), "cites": ruling.get("cites"), "tally": trial["tally"],
    }  # fmt: skip


def run(demo: Rehearsal) -> None:
    began = time.monotonic()
    loaded = subprocess.run(
        [sys.executable, "scripts/demo_cli.py", "load"], cwd=ROOT, env=demo.env,
        capture_output=True, text=True, check=False,
    )  # fmt: skip
    demo.must("the data loads into an empty store", loaded.returncode == 0,
              time.monotonic() - began, loaded.stderr[-300:])  # fmt: skip
    demo.must("the server starts", True, demo.start())

    trial, seconds = demo.arraign(FIRST)
    demo.times["full_trial_to_vote"] = seconds
    demo.must(f"'{FIRST}' goes to the room's vote", trial["phase"] == "voting", seconds, brief(trial))
    began = time.monotonic()
    # No cookie is sent back, so the guard counts every one as another phone.
    for guilty in (True, True, True, True, False):
        demo.call("POST", "vote", {"voter": str(uuid4()), "guilty": guilty})
    tally = demo.call("GET", "state")["trial"]["tally"]
    demo.must("five phones vote 4 guilty to 1 not guilty", tally == {"guilty": 4, "not_guilty": 1},
              time.monotonic() - began, tally)  # fmt: skip
    began = time.monotonic()
    demo.call("POST", "close", {}, presenter=True)
    trial = demo.wait_for(*DONE)
    first = trial["ruling"] or {}
    demo.times["close_to_entered"] = time.monotonic() - began
    demo.must("the room's verdict is guilty and entered",
              (first.get("verdict"), first.get("status")) == ("GUILTY", "entered"),
              demo.times["close_to_entered"], brief(trial))  # fmt: skip
    print(f"      the room's case: {first['name']}, status: {first['status']}")
    began, register = time.monotonic(), demo.folder / "store" / "register.json"
    while (pending := json.loads(register.read_text())["pending"]) and time.monotonic() - began < 60:
        time.sleep(POLL_SECONDS)
    demo.must("the register is empty before the kill, so Cognee alone carries the case",
              not pending, time.monotonic() - began, list(pending))  # fmt: skip
    print(f"      verdicts still waiting in the register: {len(pending)}")

    began = time.monotonic()
    demo.kill()
    demo.start()
    kept = [c["name"] for c in demo.call("GET", "state")["cases"] if c["source"] == "room"]
    demo.times["restart"] = time.monotonic() - began
    demo.must("after kill -9 and a restart the case is still there", kept == [first["name"]],
              demo.times["restart"], kept)  # fmt: skip

    trial, seconds = demo.arraign(SECOND)
    demo.times["ruling_by_precedent"] = seconds
    ruling, spoken = trial["ruling"] or {}, trial["instructions"] or {"text": "", "citations": []}
    found = brief(trial)
    demo.check(f"'{SECOND}' is decided by precedent", trial["decided_by"] == "precedent", seconds, found)
    demo.check("the verdict is guilty", ruling.get("verdict") == "GUILTY", seconds, found)
    demo.check("nobody voted", trial["tally"] == {"guilty": 0, "not_guilty": 0}, seconds, found)
    named = [c["label"] for c in spoken["citations"] if c["kind"] == "case"]
    demo.check(
        f"the judge cites {first['name']}",
        ruling.get("cites") == [first["number"]]
        and first["name"] in spoken["text"]
        and first["name"] in named,
        seconds,
        {**found, "named": named},
    )
    demo.check("the graph path is commit, statute, case",
               [s["type"] for s in trial["path"]] == ["commit", "statute", "case"],
               seconds, trial["path"])  # fmt: skip

    trial, seconds = demo.arraign(HARMLESS)
    convicted = trial["decided_by"] == "precedent" and (trial["ruling"] or {})["verdict"] == "GUILTY"
    demo.check(f"'{HARMLESS}' is not convicted by precedent",
               trial["phase"] != "failed" and not convicted, seconds, brief(trial))  # fmt: skip
    print(f"      it ended in: {trial['phase']}, decided by {trial['decided_by']}")

    demo.kill()
    demo.start(recall="off")
    trial, seconds = demo.arraign(SECOND)
    demo.check(f"with recall off, '{SECOND}' gets no ruling by precedent",
               trial["decided_by"] is None and trial["ruling"] is None and not trial["path"],
               seconds, brief(trial))  # fmt: skip
    print(f"      the court said: {trial['error'] or trial['phase']}")


def dollars(store: Path) -> float | None:
    """What the court's own ledger says the run cost."""
    from court import budget

    os.environ["COURT_STORE"] = str(store)
    return round(sum(budget.spent().values()), 4)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8190)
    parser.add_argument("--out", type=Path, help="where to write the results as JSON")
    parser.add_argument("--stub", action="store_true", help="the tests' stub model, free")
    args = parser.parse_args()
    sample = ROOT.parent / "commit-court-sample"
    os.environ.setdefault("COURT_DOCKET_REPO", str(sample))
    folder = Path(tempfile.mkdtemp(prefix="court-rehearsal-"))
    os.environ["COURT_STORE"] = str(folder / "store")
    from court.config import configure

    configure()  # the settings the server will use; only the model's name is read here
    model = "STUB" if args.stub else os.environ.get("LLM_MODEL", "unknown")
    started = datetime.now().astimezone().isoformat(timespec="seconds")
    print(f"Rehearsal {started}, model {model}, files in {folder}", flush=True)
    demo, broke = Rehearsal(args.port, folder, args.stub), None
    try:
        run(demo)
    except (Broken, OSError) as error:
        broke = str(error)
        print(f"FAIL  the rehearsal stopped: {broke}")
    finally:
        demo.kill()
    passed = broke is None and all(c["passed"] for c in demo.checks)
    out = args.out or folder / "rehearsal.json"
    out.write_text(json.dumps({
        "started": started, "model": model, "passed": passed, "stopped_by": broke,
        "seconds": {name: round(value, 1) for name, value in demo.times.items()},
        "dollars": 0 if args.stub else dollars(folder / "store"), "checks": demo.checks,
    }, indent=2) + "\n")  # fmt: skip
    print(f"{'All checks passed' if passed else 'The rehearsal FAILED'}. Results: {out}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
