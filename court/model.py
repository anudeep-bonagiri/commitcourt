"""One structured call to the configured LLM. Nothing here knows any law."""

import json
import logging
import os
import time
from collections.abc import Callable
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from court import budget
from court.config import configure
from court.errors import ModelUnavailable

log = logging.getLogger("court")
T = TypeVar("T", bound=BaseModel)
TIMEOUT_SECONDS = 45
# A reasoning model's thinking counts against the limit, so a low one can leave no text.
MAX_TOKENS = 4000
MAX_TOKENS_AFTER_EMPTY = 6000
REASONING_EFFORT = "low"
ATTEMPTS = 2

AISA_URL = "https://api.aisa.one/v1"
AISA_TIMEOUT_SECONDS = 12
AISA_PAUSE_SECONDS = 120  # how long AIsa is left alone once it says the account is empty
_aisa_paused_until = 0.0


def _complete(messages: list[dict[str, str]], max_tokens: int = MAX_TOKENS) -> str:
    """The model's text, or "" when it said nothing or was cut off at the limit."""
    configure()
    import litellm

    litellm.suppress_debug_info = True
    try:
        answer = budget.completion(
            model=os.environ.get("LLM_MODEL", ""),
            api_base=os.environ.get("LLM_ENDPOINT") or None,
            api_key=os.environ.get("LLM_API_KEY") or None,
            messages=messages,
            max_tokens=max_tokens,
            reasoning_effort=REASONING_EFFORT,
            temperature=0.3,
            response_format={"type": "json_object"},
            timeout=TIMEOUT_SECONDS,
            num_retries=1,
            drop_params=True,
        )
    except ModelUnavailable:
        raise  # out of money, or the price is unknown
    except Exception as error:
        # The provider's message may quote the request, so only known causes are passed on.
        if "not enough balance" in str(error).lower():
            raise ModelUnavailable("The model provider says: not enough balance.") from None
        raise ModelUnavailable(f"The model call failed ({type(error).__name__}).") from None
    if not answer.choices or answer.choices[0].finish_reason == "length":
        return ""
    return answer.choices[0].message.content or ""


def other_model(role: str) -> str | None:
    """The AIsa model this role is set to use right now, or None for the default model.

    Only the prosecution can have one, and only when COURT_PROSECUTION_MODEL names it.
    """
    configure()
    name = budget.setting("COURT_PROSECUTION_MODEL") if role == "prosecution" else ""
    if name not in budget.AISA_PRICES or not os.environ.get("AISA_API_KEY"):
        return None
    return name if time.monotonic() >= _aisa_paused_until else None


def _complete_aisa(name: str, messages: list[dict[str, str]], max_tokens: int = MAX_TOKENS) -> str:
    """Like _complete, but one try at AIsa. Any trouble is a ModelUnavailable."""
    global _aisa_paused_until
    import litellm

    litellm.suppress_debug_info = True
    try:
        answer = budget.completion(
            model=f"openai/{name}",  # the protocol AIsa speaks, not the maker
            api_base=AISA_URL,
            api_key=os.environ["AISA_API_KEY"],
            messages=messages,
            max_tokens=max_tokens,
            temperature=0.3,
            response_format={"type": "json_object"},
            timeout=AISA_TIMEOUT_SECONDS,
        )
    except ModelUnavailable:
        raise
    except Exception as error:
        if getattr(error, "status_code", None) == 402 or "recharge_required" in str(error):
            _aisa_paused_until = time.monotonic() + AISA_PAUSE_SECONDS
            raise ModelUnavailable("AIsa says the account is empty.") from None
        raise ModelUnavailable(f"The call to AIsa failed ({type(error).__name__}).") from None
    if name not in str(answer.model):
        raise ModelUnavailable("AIsa answered with another model than the one asked for.")
    if not answer.choices or answer.choices[0].finish_reason == "length":
        return ""
    return answer.choices[0].message.content or ""


def signed(
    system: str,
    user: str,
    shape: type[T],
    check: Callable[[T], str | None] = lambda _: None,
    other: str | None = None,
) -> tuple[T, str]:
    """Like structured, and also says which model wrote the answer.

    `other` is the model to ask first, from other_model(). When it fails, the default model
    starts over, so the name returned is always the one that wrote this very answer.
    """
    if other:

        def ask(messages: list[dict[str, str]], **more_room: int) -> str:
            return _complete_aisa(other, messages, **more_room)

        try:
            return _ask_for(ask, system, user, shape, check), f"{other} via AIsa"
        except ModelUnavailable as error:
            log.warning("The default model speaks instead. %s", error)
    answer = structured(system, user, shape, check)
    return answer, os.environ.get("LLM_MODEL") or "unknown"


def structured(
    system: str, user: str, shape: type[T], check: Callable[[T], str | None] = lambda _: None
) -> T:
    """Ask the default model for one JSON object of this shape."""
    return _ask_for(_complete, system, user, shape, check)


def _ask_for(
    complete: Callable[..., str],
    system: str,
    user: str,
    shape: type[T],
    check: Callable[[T], str | None],
) -> T:
    """Ask for one JSON object of this shape.

    `check` returns what is wrong with an answer, or None. The model gets one more try
    with that complaint, or with more room when it said nothing. A second bad answer is an
    error, never a made-up result.
    """
    system = f"{system}\n\nAnswer with one JSON object and nothing else, matching this schema:\n"
    system += json.dumps(shape.model_json_schema())
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    problem, more_room = "", {}
    for _ in range(ATTEMPTS):
        raw = complete(messages, **more_room)
        if not raw.strip():
            problem = "it was empty or cut off."
            more_room = {"max_tokens": MAX_TOKENS_AFTER_EMPTY}
            continue
        try:
            answer = shape.model_validate_json(raw[raw.find("{") : raw.rfind("}") + 1])
            problem = check(answer) or ""
        except ValidationError as error:
            problem = f"not valid for the schema: {error.errors(include_input=False)[:3]}"
        if not problem:
            return answer
        messages += [
            {"role": "assistant", "content": raw},
            {"role": "user", "content": f"That answer is wrong: {problem} Answer again."},
        ]
    raise ModelUnavailable(f"The model gave no usable answer: {problem[:300]}")
