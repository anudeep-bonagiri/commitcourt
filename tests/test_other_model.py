"""The prosecution's optional model at AIsa. Both providers are STUBS: no real calls.

AIsa is a small HTTP server on this machine, so the real client and the real ledger run.
"""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from types import SimpleNamespace

import pytest
from pydantic import BaseModel

from court import budget, model, sdk
from court.memory import Hit

GROK = "grok-4.20-0309-non-reasoning"
GOOD = (200, '{"word": "STUB AIsa"}')


class Shape(BaseModel):
    word: str


@pytest.fixture
def aisa(monkeypatch, tmp_path):
    asked, replies = [], []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            asked.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            status, text, *wait = replies.pop(0)
            time.sleep(wait[0] if wait else 0)
            body = {
                "id": "stub", "object": "chat.completion", "created": 1, "model": GROK,
                "choices": [{"index": 0, "finish_reason": "stop",
                             "message": {"role": "assistant", "content": text}}],
                "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1100},
            } if status == 200 else {"error": {"code": text, "message": text}}  # fmt: skip
            try:
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(body).encode())
            except OSError:
                pass  # the court hung up

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    default = []

    def complete(messages, **_):
        default.append(messages)
        return '{"word": "STUB default"}'

    monkeypatch.setattr(model, "configure", lambda: None)
    monkeypatch.setattr(model, "AISA_URL", f"http://127.0.0.1:{server.server_port}/v1")
    monkeypatch.setattr(model, "_aisa_paused_until", 0.0)
    monkeypatch.setattr(model, "_complete", complete)
    monkeypatch.setenv("COURT_STORE", str(tmp_path))
    monkeypatch.setenv("LLM_MODEL", "stub-default")
    monkeypatch.setenv("AISA_API_KEY", "stub")
    monkeypatch.setenv("COURT_PROSECUTION_MODEL", GROK)
    yield SimpleNamespace(asked=asked, replies=replies, default=default)
    server.shutdown()
    server.server_close()


def speak(role="prosecution"):
    answer, wrote = model.signed("STUB", "STUB", Shape, other=model.other_model(role))
    return answer.word, wrote


BY_DEFAULT = ("STUB default", "stub-default")


def test_switched_on_the_prosecution_alone_uses_it(aisa):
    aisa.replies += [GOOD]
    assert speak() == ("STUB AIsa", f"{GROK} via AIsa")
    assert aisa.asked[0]["model"] == GROK
    assert speak("defense") == BY_DEFAULT
    assert len(aisa.asked) == 1


@pytest.mark.parametrize(
    ("name", "value"),
    [("AISA_API_KEY", ""), ("COURT_PROSECUTION_MODEL", "off"), ("COURT_PROSECUTION_MODEL", "x")],
)
def test_it_is_off_without_a_key_or_without_one_of_the_two_names(aisa, monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    assert speak() == BY_DEFAULT
    assert aisa.asked == []


def test_the_key_alone_turns_nothing_on(aisa, monkeypatch):
    monkeypatch.delenv("COURT_PROSECUTION_MODEL")
    monkeypatch.setattr(budget, "env_file", lambda: None)
    assert speak() == BY_DEFAULT
    assert aisa.asked == []


def test_an_empty_account_is_asked_once_and_then_left_alone(aisa, monkeypatch):
    aisa.replies += [(402, "recharge_required"), GOOD]
    assert speak() == BY_DEFAULT
    assert speak() == BY_DEFAULT
    assert len(aisa.asked) == 1
    later = time.monotonic() + model.AISA_PAUSE_SECONDS
    monkeypatch.setattr(model.time, "monotonic", lambda: later)
    assert speak() == ("STUB AIsa", f"{GROK} via AIsa")


def test_aisa_down_is_one_call_and_the_default_speaks(aisa):
    aisa.replies += [(500, "down")]
    assert speak() == BY_DEFAULT
    assert len(aisa.asked) == 1


def test_a_slow_aisa_is_not_waited_for(aisa, monkeypatch):
    assert model.AISA_TIMEOUT_SECONDS == 12
    monkeypatch.setattr(model, "AISA_TIMEOUT_SECONDS", 0.3)
    aisa.replies += [(*GOOD, 1.0)]
    assert speak() == BY_DEFAULT


def test_nonsense_twice_and_the_default_starts_over(aisa):
    aisa.replies += [(200, "nonsense"), (200, '{"no": 1}')]
    assert speak() == BY_DEFAULT
    assert len(aisa.asked) == 2
    assert len(aisa.default[0]) == 2, "the default model must not see the other's answers"


def test_the_budget_counts_it_at_the_listed_price(aisa):
    aisa.replies += [GOOD]
    speak()
    assert sum(budget.spent().values()) == pytest.approx((1000 * 1.25 + 100 * 2.50) / 1e6)


def test_the_budget_can_refuse_it(aisa, monkeypatch):
    monkeypatch.setenv("COURT_BUDGET_TOTAL", "0.000001")
    assert speak() == BY_DEFAULT
    assert aisa.asked == []


@pytest.mark.parametrize("on", [True, False])
def test_aisa_gets_no_private_notes_and_no_case_of_the_room(aisa, monkeypatch, on):
    def hit(entry, kind, text):
        return Hit(entry, kind, "STUB", entry, text, None)

    found = [
        (SimpleNamespace(number=n, source=source), hit(f"case:{n}", "Case", text))
        for n, source, text in ((1, "sample", "SAMPLE CASE"), (2, "room", "ROOM CASE"))
    ]
    monkeypatch.setattr(sdk, "cases_under", lambda _: found)
    monkeypatch.setattr(sdk, "_similar_cases", lambda *_: [])
    monkeypatch.setattr(sdk.memory, "recall", lambda *_: [hit("n", "Argument", "PRIVATE NOTE")])
    monkeypatch.setattr(sdk.memory, "graph", lambda: None)
    monkeypatch.setattr(sdk.cases, "from_graph", lambda _: [case for case, _ in found])
    speech = '{"text": "STUB", "sources": ["S1"]}'
    monkeypatch.setattr(
        model, "_complete", lambda messages, **_: aisa.default.append(messages) or speech
    )
    if not on:
        monkeypatch.setenv("COURT_PROSECUTION_MODEL", "off")
    aisa.replies += [(200, speech)]
    charged = SimpleNamespace(
        statute="STUB", facts="STUB", rule=hit("r", "Statute", "RULE"),
        evidence=[hit("e", "Commit", "EVIDENCE")],
    )  # fmt: skip
    said = sdk.argue("prosecution", None, charged)
    sent = json.dumps(aisa.asked if on else aisa.default)
    assert all(word in sent for word in ("RULE", "EVIDENCE", "SAMPLE CASE"))
    assert ("ROOM CASE" in sent) is not on and ("PRIVATE NOTE" in sent) is not on
    assert said.model == (f"{GROK} via AIsa" if on else "stub-default")
