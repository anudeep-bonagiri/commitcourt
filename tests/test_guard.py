"""The guard and the budget. Every model here is a STUB: litellm's own mock_response, which
never opens a connection, and a fixture that refuses connections to anywhere but this Mac.
All secrets are invented.
"""

import asyncio
import os
import socket
import subprocess
import sys
import threading
import time
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from court import budget, guard, model
from court.config import ROOT
from court.errors import ModelUnavailable

PROXY, KEY = "invented-proxy-secret", "invented-presenter-key"
MODEL = "gpt-4o-mini"
ASK = [{"role": "user", "content": "hello"}]


@pytest.fixture(autouse=True)
def stub_world(monkeypatch, tmp_path):
    """A new store, no settings from outside, and no way to reach the real API."""
    for name in list(os.environ):
        if name.startswith(("COURT_", "LLM_", "OPENAI_", "EMBEDDING_")):
            monkeypatch.delenv(name)
    monkeypatch.setenv("COURT_ENV_FILE", str(tmp_path / "no-such-file"))
    monkeypatch.setenv("COURT_STORE", str(tmp_path / "store"))
    monkeypatch.setenv("LITELLM_LOCAL_MODEL_COST_MAP", "True")
    monkeypatch.setenv("LITELLM_MODE", "PRODUCTION")  # litellm must not look for a .env file
    monkeypatch.setattr(guard, "configure", lambda: None)
    monkeypatch.setattr(model, "configure", lambda: None)
    connect = socket.socket.connect

    def local_only(self, address):
        if self.family != socket.AF_UNIX and address[0] not in ("127.0.0.1", "::1"):
            raise AssertionError("a test tried to reach the network")
        return connect(self, address)

    monkeypatch.setattr(socket.socket, "connect", local_only)
    budget.trial_paid_by(None)
    yield
    budget.trial_paid_by(None)


class StubRoom:
    def __init__(self):
        self.phase, self.votes, self.paid_by, self.bodies = None, {}, [], []

    def trial(self):
        return SimpleNamespace(phase=self.phase) if self.phase else None


def stub_court(monkeypatch, public=True, **settings):
    """A stand-in for the API behind the real guard."""
    if public:
        settings = {"COURT_PROXY_SECRET": PROXY, "COURT_PRESENTER_KEY": KEY, **settings}
    for name, value in settings.items():
        monkeypatch.setenv(name, str(value))
    app, room = FastAPI(), StubRoom()

    @app.get("/api/state")
    def state():
        return {}

    @app.post("/api/vote")
    async def vote(request: Request):
        body = await request.json()
        room.votes[body["voter"]] = body["guilty"]
        return {"tally": len(room.votes)}

    @app.post("/api/clerk")
    def clerk():
        room.paid_by.append(budget.payer())
        return {"answer": "STUB"}

    @app.post("/api/arraign", status_code=202)
    def arraign():
        room.phase = "evidence"
        threading.Thread(target=lambda: room.paid_by.append(budget.payer())).start()
        return {}

    @app.post("/api/close")
    @app.post("/api/appeal")
    @app.post("/api/expunge")
    def presenter():
        return {}

    guard.install(app, room)
    return app, room


def visitor(app, address="203.0.113.7", **headers) -> TestClient:
    sent = {"X-Court-Proxy": PROXY, "X-Court-Client": address, **headers}
    return TestClient(app, base_url="https://court.test", headers=sent)


def presenter(app, **kwargs) -> TestClient:
    return visitor(app, **{"X-Court-Key": KEY}, **kwargs)


def vote(client, guilty=True):
    return client.post("/api/vote", json={"voter": str(uuid4()), "guilty": guilty})


def refused(answer, status):
    assert answer.status_code == status, answer.text
    assert set(answer.json()) == {"detail"} and answer.json()["detail"].endswith(".")
    return answer


# --- Access --------------------------------------------------------------------------


def test_tunnel_address_is_useless_without_the_proxy_secret(monkeypatch):
    app, _ = stub_court(monkeypatch)
    for headers in ({}, {"X-Court-Proxy": "wrong"}, {"X-Court-Proxy": "\xff"}):
        client = TestClient(app, headers={k: v.encode("latin-1") for k, v in headers.items()})
        refused(client.get("/api/state"), 403)
        refused(client.post("/api/clerk", json={}), 403)
        refused(client.post("/api/close", headers={"X-Court-Key": KEY}), 403)
    twice = [("X-Court-Proxy", "wrong"), ("X-Court-Proxy", PROXY)]
    refused(TestClient(app).get("/api/state", headers=twice), 403)
    assert visitor(app).get("/api/state").status_code == 200


@pytest.mark.parametrize("path", ["arraign", "close", "appeal", "expunge", "anything-new"])
def test_presenter_actions_need_the_key(monkeypatch, path):
    app, _ = stub_court(monkeypatch)
    refused(visitor(app).post(f"/api/{path}", json={}), 403)
    refused(visitor(app, **{"X-Court-Key": "wrong"}).post(f"/api/{path}", json={}), 403)
    if path != "anything-new":
        assert presenter(app).post(f"/api/{path}", json={}).status_code in (200, 202)


@pytest.mark.parametrize("key", ["", "x" * 15])
def test_refuses_to_start_without_a_real_presenter_key(monkeypatch, key):
    with pytest.raises(RuntimeError, match="COURT_PRESENTER_KEY"):
        stub_court(monkeypatch, COURT_PRESENTER_KEY=key)


def test_local_development_is_not_blocked(monkeypatch):
    app, room = stub_court(monkeypatch, public=False, COURT_VOTES_PER_MINUTE=1)
    client = TestClient(app)
    assert client.post("/api/close").status_code == 200
    assert [vote(client).status_code for _ in range(3)] == [200] * 3
    assert len(room.votes) == 3 and "set-cookie" not in client.get("/api/state").headers


def test_wrong_keys_are_slowed_down_but_the_right_one_is_not(monkeypatch):
    app, _ = stub_court(monkeypatch, COURT_WRONG_KEYS_PER_MINUTE=5)
    waits = []

    async def stub_sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(guard.asyncio, "sleep", stub_sleep)
    guesser = visitor(app, **{"X-Court-Key": "wrong"})
    for _ in range(5):
        refused(guesser.post("/api/close"), 403)
    assert waits == [0.25, 0.5]
    assert int(refused(guesser.post("/api/close"), 429).headers["retry-after"]) > 0
    assert presenter(app).post("/api/close").status_code == 200


# --- Devices and limits --------------------------------------------------------------


def test_device_cookie_is_signed_and_locked_down(monkeypatch):
    app, _ = stub_court(monkeypatch)
    cookie = visitor(app).get("/api/state").headers["set-cookie"]
    for flag in ("HttpOnly", "Secure", "SameSite=Lax", "Path=/"):
        assert flag in cookie
    forged = f"{guard.COOKIE}={'a' * 32}.{'b' * 64}"
    answer = visitor(app, Cookie=forged).get("/api/state")
    assert guard.COOKIE in answer.headers["set-cookie"]  # not believed, so a new one


def test_a_phone_on_plain_http_is_still_one_voter(monkeypatch):
    """Without the proxy there may be no https, and a browser drops a Secure cookie there."""
    app, room = stub_court(monkeypatch, False, COURT_PRESENTER_KEY=KEY)
    phone = TestClient(app, base_url="http://192.0.2.1:8100")
    assert [vote(phone, g).json()["tally"] for g in (True, True, False)] == [1, 1, 1]
    secure = TestClient(app, base_url="https://court.test").get("/api/state")
    assert "Secure" in secure.headers["set-cookie"]


def test_one_vote_per_device_whatever_voter_id_is_sent(monkeypatch):
    app, room = stub_court(monkeypatch)
    first, second = visitor(app), visitor(app)
    assert [vote(first, g).json()["tally"] for g in (True, True, False)] == [1, 1, 1]
    assert list(room.votes.values()) == [False]  # changeable
    assert vote(second).json()["tally"] == 2


def test_cleared_cookie_runs_into_the_address_limit(monkeypatch):
    app, room = stub_court(monkeypatch, COURT_ADDRESS_DEVICES_PER_HOUR=3)
    statuses = [vote(visitor(app)).status_code for _ in range(5)]
    assert statuses == [200, 200, 200, 429, 429] and len(room.votes) == 3
    assert vote(visitor(app, address="198.51.100.1")).status_code == 200


def test_ipv6_neighbours_are_one_address(monkeypatch):
    app, _ = stub_court(monkeypatch, COURT_ADDRESS_DEVICES_PER_HOUR=1)
    assert vote(visitor(app, address="2001:db8::1")).status_code == 200
    refused(vote(visitor(app, address="2001:db8::2")), 429)


def test_forged_client_address_is_ignored_without_the_proxy(monkeypatch):
    app, _ = stub_court(
        monkeypatch, False, COURT_PRESENTER_KEY=KEY, COURT_ADDRESS_DEVICES_PER_HOUR=1
    )
    assert vote(visitor(app, address="198.51.100.1")).status_code == 200
    refused(vote(visitor(app, address="198.51.100.2")), 429)


def test_vote_limit(monkeypatch):
    app, _ = stub_court(monkeypatch)
    client = visitor(app)
    assert {vote(client).status_code for _ in range(30)} == {200}
    assert 0 < int(refused(vote(client), 429).headers["retry-after"]) <= 60


def test_clerk_limits_survive_a_restart(monkeypatch):
    app, _ = stub_court(monkeypatch)
    client = visitor(app)
    assert [client.post("/api/clerk").status_code for _ in range(6)] == [200] * 5 + [429]
    again, _ = stub_court(monkeypatch)
    restarted = visitor(again)
    restarted.cookies = client.cookies
    refused(restarted.post("/api/clerk"), 429)


def test_clerk_daily_limit(monkeypatch):
    app, _ = stub_court(monkeypatch, COURT_CLERK_PER_DAY=2)
    client = visitor(app)
    assert [client.post("/api/clerk").status_code for _ in range(3)] == [200, 200, 429]


def test_paid_requests_are_limited_by_address(monkeypatch):
    app, _ = stub_court(monkeypatch, COURT_ADDRESS_PAID_PER_HOUR=2)
    assert [visitor(app).post("/api/clerk").status_code for _ in range(3)] == [200, 200, 429]


def test_body_limit_with_and_without_a_declared_length(monkeypatch):
    app, _ = stub_court(monkeypatch)
    refused(visitor(app).post("/api/clerk", content=b"x" * 8193), 413)
    refused(visitor(app).post("/api/clerk", content=iter([b"x" * 5000, b"x" * 5000])), 413)
    assert visitor(app).post("/api/clerk", content=b"x" * 8192).status_code == 200


def test_one_slot_is_always_the_presenters(monkeypatch):
    app, room = stub_court(monkeypatch)
    court = guard.Guard(app, room, PROXY, KEY, dict(guard.LIMITS))

    async def scenario():
        await court._take_slot(presenter=False)
        await court._take_slot(presenter=False)
        with pytest.raises(guard.Refused) as full:
            await court._take_slot(presenter=False)
        assert full.value.status == 429
        # Two slow clerk questions cannot keep the presenter from closing the vote.
        await asyncio.wait_for(court._take_slot(presenter=True), 1)
        waiting = asyncio.create_task(court._take_slot(presenter=True))
        await asyncio.sleep(0.05)
        court.jobs -= 1
        with pytest.raises(guard.Refused):  # the free slot is the presenter's
            await court._take_slot(presenter=False)
        await waiting
        court.jobs, room.phase = 0, "arguments"  # a running trial is one of the audience's two
        await court._take_slot(presenter=False)
        with pytest.raises(guard.Refused):
            await court._take_slot(presenter=False)

    asyncio.run(scenario())


def test_dropping_the_cookie_does_not_get_round_the_clerks_daily_limit(monkeypatch):
    app, _ = stub_court(monkeypatch, COURT_CLERK_ALL_PER_DAY=3)
    asked = [visitor(app, address=f"198.51.100.{n}").post("/api/clerk") for n in range(5)]
    assert [answer.status_code for answer in asked] == [200, 200, 200, 429, 429]


def test_a_full_address_does_not_lock_out_the_presenter(monkeypatch):
    app, _ = stub_court(
        monkeypatch, COURT_ADDRESS_DEVICES_PER_HOUR=1, COURT_ADDRESS_READS_PER_MINUTE=2,
        COURT_ADDRESS_PAID_PER_HOUR=1, COURT_VOTES_PER_MINUTE=1,
    )  # fmt: skip
    assert vote(visitor(app)).status_code == 200
    refused(vote(visitor(app)), 429)
    assert [visitor(app).get("/api/state").status_code for _ in range(3)] == [200, 200, 429]
    for _ in range(3):
        for path in ("arraign", "close", "appeal", "expunge", "clerk"):
            assert presenter(app).post(f"/api/{path}", json={}).status_code in (200, 202)
        assert presenter(app).get("/api/state").status_code == 200
        assert vote(presenter(app)).status_code == 200


def test_every_path_needs_the_proxy_secret(monkeypatch):
    app, _ = stub_court(monkeypatch)
    for path in ("/", "/docs", "/openapi.json", "/app.js", "/api", "/nothing"):
        refused(TestClient(app).get(path), 403)
    assert visitor(app).get("/openapi.json").status_code == 200


# --- Money ---------------------------------------------------------------------------


def spend(who: str, dollars: float) -> None:
    with budget.paid_by(who):
        budget.settle(uuid4().hex, dollars)


def test_402_when_the_money_is_gone(monkeypatch):
    app, room = stub_court(monkeypatch)
    client = visitor(app)
    client.post("/api/clerk")
    spend(room.paid_by[0], 5)
    assert "retry-after" not in refused(client.post("/api/clerk"), 402).headers
    assert visitor(app).post("/api/clerk").status_code == 200  # another device still can
    spend("device-other", 5)
    refused(visitor(app).post("/api/clerk"), 402)
    refused(presenter(app).post("/api/arraign"), 402)
    assert presenter(app).post("/api/close").status_code == 200  # the vote can still be closed
    assert vote(client).status_code == 200


def test_the_clerk_never_spends_the_money_kept_for_trials(monkeypatch):
    app, _ = stub_court(monkeypatch)
    spend("device-other", 5.9)
    assert visitor(app).post("/api/clerk").status_code == 200
    with budget.paid_by("device-a", keep=budget.kept_for_trials()):
        with pytest.raises(budget.BudgetSpent):
            budget.reserve(0.2, ["too-much"])  # a call that would reach into the 4 dollars
        budget.reserve(0.05, ["fits"])
    spend("device-other", 0.1)
    refused(visitor(app).post("/api/clerk"), 402)
    refused(presenter(app).post("/api/clerk"), 402)
    assert presenter(app).post("/api/arraign").status_code == 202


def test_trial_threads_are_paid_by_whoever_started_the_trial(monkeypatch):
    app, room = stub_court(monkeypatch)
    starter, other = presenter(app), visitor(app)
    starter.post("/api/arraign")
    other.post("/api/clerk")
    time.sleep(0.1)
    trial, clerk = room.paid_by
    assert trial.startswith("device-") and clerk.startswith("device-") and trial != clerk
    assert budget.payer() == trial


def test_refused_arraign_does_not_change_who_pays(monkeypatch):
    app, _ = stub_court(monkeypatch)
    budget.trial_paid_by("device-first")
    app.router.routes = [r for r in app.router.routes if r.path != "/api/arraign"]
    assert presenter(app).post("/api/arraign").status_code == 404
    assert budget.payer() == "device-first"


def rows():
    with budget._write() as db:
        return db.execute("SELECT payer, dollars, state FROM ledger").fetchall()


def test_stub_model_call_is_counted_once_at_its_real_cost():
    answer = budget.completion(
        model=MODEL, messages=ASK, max_tokens=50, num_retries=1, mock_response="STUB"
    )
    time.sleep(0.5)  # litellm's own callback arrives later, from another thread
    usage = answer.usage
    expected = usage.prompt_tokens * 1.5e-7 + usage.completion_tokens * 6e-7
    assert rows() == [("local", pytest.approx(expected), "settled")]


def test_stub_cognee_calls_are_reserved_and_counted_once():
    import litellm

    budget.watch()

    async def call():
        await litellm.acompletion(model=MODEL, messages=ASK, max_tokens=50, mock_response="STUB")
        before = rows()
        await asyncio.sleep(1)
        return before

    with budget.paid_by("device-a"):
        asyncio.run(call())
    ((who, dollars, state),) = rows()
    assert (who, state) == ("device-a", "settled") and 0 < dollars < 1e-4


def test_stub_cognee_call_is_refused_when_the_money_is_gone():
    import litellm

    budget.watch()
    spend("local", 10)
    with pytest.raises(budget.BudgetSpent):
        asyncio.run(litellm.acompletion(
            model=MODEL, messages=ASK, max_tokens=50, mock_response="STUB"))  # fmt: skip


def stub_completion(monkeypatch, *outcomes):
    """litellm.completion replaced by a STUB that raises or returns these, in order."""
    import litellm

    budget.watch()
    left, seen = list(outcomes), []

    def stub(**kwargs):
        seen.append(rows())
        outcome = left.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    monkeypatch.setattr(litellm, "completion", stub)
    return seen


def stub_answer(tokens_in, tokens_out):
    usage = SimpleNamespace(prompt_tokens=tokens_in, completion_tokens=tokens_out,
                            total_tokens=tokens_in + tokens_out)  # fmt: skip
    return SimpleNamespace(usage=usage)


def test_stub_failure_keeps_its_reservation_and_the_retry_is_settled(monkeypatch):
    import litellm

    timeout = litellm.Timeout("STUB", MODEL, "openai")
    seen = stub_completion(monkeypatch, timeout, stub_answer(10, 10))
    ask = {"model": MODEL, "messages": ASK, "max_tokens": 1000}
    budget.completion(**ask, num_retries=1)
    worst = budget.worst_cost(ask)
    assert [r[1:] for r in seen[0]] == [(worst, "reserved")] * 2  # the retry is reserved too
    assert sorted(r[1] for r in rows()) == pytest.approx([7.5e-6, worst])


def test_stub_answer_without_usage_keeps_the_reservation(monkeypatch):
    stub_completion(monkeypatch, stub_answer(0, 0))
    ask = {"model": MODEL, "messages": ASK, "max_tokens": 1000}
    budget.completion(**ask)
    assert [r[1] for r in rows()] == [budget.worst_cost(ask)]


def test_two_calls_racing_for_the_last_of_the_budget(monkeypatch):
    monkeypatch.setenv("COURT_BUDGET_TOTAL", "1")
    start, won = threading.Barrier(8), []

    def race():
        start.wait()
        try:
            budget.reserve(0.6, [uuid4().hex])
            won.append(1)
        except budget.BudgetSpent:
            pass

    threads = [threading.Thread(target=race) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(won) == 1 and budget.spent() == {"local": 0.6}


def test_unknown_price_is_refused_unless_it_is_set(monkeypatch):
    sent = stub_completion(monkeypatch, stub_answer(1_000_000, 1_000_000))
    monkeypatch.setenv("LLM_MODEL", "openai/stub-model-nobody-knows")
    with pytest.raises(ModelUnavailable, match="price"):
        model._complete(ASK)
    monkeypatch.setenv("COURT_PRICE_IN", "1")
    with pytest.raises(budget.UnknownPrice):  # one of the two is not enough
        model._complete(ASK)
    assert sent == []
    monkeypatch.setenv("COURT_PRICE_OUT", "2")
    budget.completion(model="openai/stub-model-nobody-knows", messages=ASK, max_tokens=5)
    assert budget.spent() == {"local": pytest.approx(3)}


def test_price_is_found_with_and_without_the_prefix():
    assert budget.price_of(f"openai/{MODEL}") == budget.price_of(MODEL)


def test_model_passes_on_that_the_money_is_gone(monkeypatch):
    spend("local", 10)
    monkeypatch.setenv("LLM_MODEL", MODEL)
    with pytest.raises(budget.BudgetSpent) as error:
        model._complete(ASK)
    assert error.value.status == 402


def test_totals_survive_a_restart_and_the_report_holds_no_cookie(monkeypatch):
    app, room = stub_court(monkeypatch)
    client = visitor(app)
    client.post("/api/clerk")
    spend(room.paid_by[0], 1.25)
    report = subprocess.run(
        [sys.executable, "-m", "court.budget"], cwd=ROOT, env=os.environ,
        capture_output=True, text=True, check=True,
    ).stdout  # fmt: skip
    assert "Total: $1.2500 of $10.00" in report and room.paid_by[0] in report
    ident, _, signature = client.cookies[guard.COOKIE].partition(".")
    assert ident not in report and signature not in report


def test_the_real_server_has_the_guard():
    import server

    assert [m.cls for m in server.app.user_middleware] == [guard.Guard]
