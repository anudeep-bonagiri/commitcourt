"""One structured call to the configured LLM. Nothing here knows any law."""

import json
import os
from collections.abc import Callable
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from court import budget
from court.config import configure
from court.errors import ModelUnavailable

T = TypeVar("T", bound=BaseModel)
TIMEOUT_SECONDS = 45
MAX_TOKENS = 1500
ATTEMPTS = 2


def _complete(messages: list[dict[str, str]]) -> str:
    configure()
    import litellm

    litellm.suppress_debug_info = True
    try:
        answer = budget.completion(
            model=os.environ.get("LLM_MODEL", ""),
            api_base=os.environ.get("LLM_ENDPOINT") or None,
            api_key=os.environ.get("LLM_API_KEY") or None,
            messages=messages,
            max_tokens=MAX_TOKENS,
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
    return answer.choices[0].message.content or ""


def structured(
    system: str, user: str, shape: type[T], check: Callable[[T], str | None] = lambda _: None
) -> T:
    """Ask for one JSON object of this shape.

    `check` returns what is wrong with an answer, or None. The model gets one more try
    with that complaint; a second bad answer is an error, never a made-up result.
    """
    system = f"{system}\n\nAnswer with one JSON object and nothing else, matching this schema:\n"
    system += json.dumps(shape.model_json_schema())
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    problem = ""
    for _ in range(ATTEMPTS):
        raw = _complete(messages)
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
