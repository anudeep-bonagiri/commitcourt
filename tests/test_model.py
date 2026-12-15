"""An empty or cut-off answer gets a second try. The provider is a STUB: no real calls."""

from types import SimpleNamespace

import pytest
from pydantic import BaseModel

from court import model
from court.errors import ModelUnavailable


class Shape(BaseModel):
    word: str


GOOD = ('{"word": "STUB"}', "stop")
SILENT = [
    pytest.param(("", "length"), id="all thinking, no text"),
    pytest.param(('{"word": "ST', "length"), id="cut off"),
    pytest.param((None, "stop"), id="no text"),
    pytest.param((" \n", "stop"), id="blank"),
    pytest.param(None, id="no choices"),
]


@pytest.fixture
def provider(monkeypatch):
    """Answers with the queued replies and keeps what it was asked."""

    def answer(**kwargs):
        # The court goes on to change the list of messages, so keep a copy.
        asked.append({**kwargs, "messages": list(kwargs["messages"])})
        reply = replies.pop(0)
        if reply is None:
            return SimpleNamespace(choices=[])
        text, finish = reply
        message = SimpleNamespace(content=text)
        return SimpleNamespace(choices=[SimpleNamespace(message=message, finish_reason=finish)])

    asked, replies = [], []
    monkeypatch.setattr(model, "configure", lambda: None)
    monkeypatch.setattr(model.budget, "completion", answer)
    return SimpleNamespace(asked=asked, replies=replies)


def ask() -> Shape:
    return model.structured("STUB system", "STUB user", Shape)


def test_a_good_first_answer_is_one_call(provider):
    provider.replies += [GOOD]
    assert ask().word == "STUB"
    assert len(provider.asked) == 1


@pytest.mark.parametrize("silent", SILENT)
def test_a_silent_answer_is_asked_again_with_more_room(provider, silent):
    provider.replies += [silent, GOOD]
    assert ask().word == "STUB"
    first, second = provider.asked
    assert second["max_tokens"] > first["max_tokens"]
    assert second["messages"] == first["messages"], "an empty turn must not be sent back"


def test_a_wrong_answer_is_asked_again_with_the_complaint(provider):
    provider.replies += [('{"other": 1}', "stop"), GOOD]
    assert ask().word == "STUB"
    assert "That answer is wrong" in provider.asked[1]["messages"][-1]["content"]


@pytest.mark.parametrize("silent", SILENT)
def test_only_two_bad_answers_in_a_row_fail(provider, silent):
    provider.replies += [silent, silent, GOOD]
    with pytest.raises(ModelUnavailable, match="no usable answer"):
        ask()
    assert len(provider.asked) == 2
