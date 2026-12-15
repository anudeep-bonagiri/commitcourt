"""What the court has spent, what it may still spend, and how often it was asked.

Every paid call is reserved at its worst case before it is sent and replaced by its real
cost afterwards. The ledger is one SQLite file in the court's store, so a restart keeps it.

Print the spend with: python -m court.budget
"""

import json
import math
import os
import re
import secrets
import sqlite3
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from dotenv import dotenv_values

from court.config import env_file, store_dir
from court.errors import ModelUnavailable

LOCAL = "local"  # the payer when nobody came in through the guard
DAY = 86_400
SCHEMA = """
CREATE TABLE IF NOT EXISTS ledger (id TEXT PRIMARY KEY, payer TEXT, at REAL, dollars REAL, state TEXT);
CREATE TABLE IF NOT EXISTS hits (bucket TEXT, at REAL);
CREATE INDEX IF NOT EXISTS hits_by_bucket ON hits (bucket, at);
CREATE TABLE IF NOT EXISTS devices (name TEXT PRIMARY KEY, at REAL);
CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value BLOB);
"""


class BudgetSpent(ModelUnavailable):
    status = 402


class UnknownPrice(ModelUnavailable):
    """Nobody knows what this call would cost, so it is not made."""


# --- Settings ------------------------------------------------------------------------


@lru_cache
def _from_file(path: Path) -> dict[str, str | None]:
    return {k: v for k, v in dotenv_values(path).items() if k.startswith("COURT_")}


def setting(name: str) -> str:
    """From the environment, else from the env file Cognee is configured with."""
    path = env_file()
    return os.environ.get(name) or (_from_file(path).get(name) if path else "") or ""


def number(name: str, default: float) -> float:
    raw = setting(name)
    try:
        value = float(raw) if raw else default
    except ValueError:
        value = math.nan
    if not math.isfinite(value) or value < 0:
        raise RuntimeError(f"{name} must be a number that is zero or more.")
    return value


def total_limit() -> float:
    return number("COURT_BUDGET_TOTAL", 10)


def device_limit() -> float:
    return number("COURT_BUDGET_DEVICE", 5)


def kept_for_trials() -> float:
    """The clerk stops this many dollars before the total, so a trial can always be paid."""
    return number("COURT_BUDGET_TRIALS", 4)


# --- Who pays ------------------------------------------------------------------------

_asking: ContextVar[str | None] = ContextVar("court_payer", default=None)
_keep: ContextVar[float] = ContextVar("court_keep", default=0.0)
_trial_payer: str | None = None


def payer() -> str:
    """The device asking right now. A trial's own threads fall back to who started it."""
    return _asking.get() or _trial_payer or LOCAL


@contextmanager
def paid_by(device: str, keep: float = 0) -> Iterator[None]:
    """Who pays for what happens inside, and how much of the total it may not touch."""
    token, kept = _asking.set(device), _keep.set(keep)
    try:
        yield
    finally:
        _asking.reset(token)
        _keep.reset(kept)


def trial_paid_by(device: str | None) -> str | None:
    """Name who pays for the trial. Returns who did before."""
    global _trial_payer
    before, _trial_payer = _trial_payer, device
    return before


# --- The ledger ----------------------------------------------------------------------


@contextmanager
def _write() -> Iterator[sqlite3.Connection]:
    """One transaction that no other thread or process can interleave with."""
    path = store_dir() / "budget.sqlite3"
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=10, isolation_level=None)
    try:
        if db.execute("SELECT count(*) FROM sqlite_master").fetchone()[0] == 0:
            path.chmod(0o600)  # it holds the key that signs the cookies
            db.executescript(SCHEMA)
        db.execute("BEGIN IMMEDIATE")
        try:
            yield db
        except BaseException:
            db.execute("ROLLBACK")
            raise
        db.execute("COMMIT")
    finally:
        db.close()


def _room_for(db: sqlite3.Connection, who: str, dollars: float) -> None:
    """Refuse when this much more would go over a limit. Reservations count as spent."""
    total = db.execute("SELECT coalesce(sum(dollars), 0) FROM ledger").fetchone()[0]
    own = db.execute(
        "SELECT coalesce(sum(dollars), 0) FROM ledger WHERE payer = ?", (who,)
    ).fetchone()[0]
    limit = total_limit() - _keep.get()
    if total >= limit or total + dollars > limit:
        if _keep.get():
            raise BudgetSpent("What is left of the court's budget is kept for trials.")
        raise BudgetSpent("The court has spent its whole budget, so it cannot pay for this.")
    if who != LOCAL and (own >= device_limit() or own + dollars > device_limit()):
        raise BudgetSpent("This device has used up its share of the court's budget.")


def check(device: str) -> None:
    """Raise BudgetSpent when there is nothing left for this device."""
    with _write() as db:
        _room_for(db, device, 0)


def reserve(dollars: float, ids: list[str]) -> None:
    """Set aside this much for each id, or for none of them."""
    who = payer()
    with _write() as db:
        _room_for(db, who, dollars * len(ids))
        for call in ids:
            db.execute(
                "INSERT INTO ledger VALUES (?, ?, ?, ?, 'reserved')",
                (call, who, time.time(), dollars),
            )


def settle(call: str, dollars: float | None) -> None:
    """Replace a reservation with the real cost. Doing it twice changes nothing.

    An unknown cost keeps the reservation. A call nobody reserved is simply entered.
    """
    if dollars is None:
        return
    who = payer()
    with _write() as db:
        db.execute(
            "INSERT INTO ledger VALUES (?, ?, ?, ?, 'settled') ON CONFLICT (id) DO UPDATE "
            "SET dollars = excluded.dollars, state = 'settled' WHERE state = 'reserved'",
            (call, who, time.time(), dollars),
        )


def release(ids: list[str]) -> None:
    """Give back reservations for calls that were never sent."""
    if ids:
        with _write() as db:
            db.executemany("DELETE FROM ledger WHERE id = ? AND state = 'reserved'",
                           [(call,) for call in ids])  # fmt: skip


def spent() -> dict[str, float]:
    with _write() as db:
        return dict(
            db.execute("SELECT payer, sum(dollars) FROM ledger GROUP BY payer ORDER BY 2 DESC")
        )


# --- Rates and devices ---------------------------------------------------------------


def take(limits: list[tuple[str, float, int]], device: str = "", new: tuple | None = None):
    """Count one use in every (bucket, limit, seconds), or in none when one is full.

    `new` is one more limit that applies only when this device was never seen before.
    Returns None, or the bucket that is full and the seconds until it has room.
    """
    now = time.time()
    with _write() as db:
        db.execute("DELETE FROM hits WHERE at < ?", (now - DAY,))
        seen = db.execute("SELECT 1 FROM devices WHERE name = ?", (device,)).fetchone()
        limits = [*limits, new] if new and not seen else limits
        for bucket, limit, seconds in limits:
            times = [row[0] for row in db.execute(
                "SELECT at FROM hits WHERE bucket = ? AND at > ? ORDER BY at",
                (bucket, now - seconds))]  # fmt: skip
            if len(times) >= limit:
                free = times[len(times) - int(limit)] if int(limit) else now
                return bucket, max(1, math.ceil(free + seconds - now))
        for bucket in {bucket for bucket, _, _ in limits}:
            db.execute("INSERT INTO hits VALUES (?, ?)", (bucket, now))
        if device:
            db.execute("INSERT OR IGNORE INTO devices VALUES (?, ?)", (device, now))
    return None


def signing_key() -> bytes:
    """A random key made once per store, so cookies survive a restart."""
    with _write() as db:
        db.execute("INSERT OR IGNORE INTO secrets VALUES ('cookie', ?)", (secrets.token_bytes(32),))
        return db.execute("SELECT value FROM secrets WHERE name = 'cookie'").fetchone()[0]


# --- Prices --------------------------------------------------------------------------


# Dollars per million tokens in and out, from AIsa's price list on December 15, 2026.
AISA_PRICES = {
    "grok-4.20-0309-non-reasoning": (1.25, 2.50),
    "grok-4.3": (1.25, 2.50),
}


@dataclass(frozen=True)
class Price:
    table: dict[str, Any]

    def cost(self, tokens_in: int, tokens_out: int) -> float:
        return tokens_in * self._rate("input", tokens_in) + tokens_out * self._rate(
            "output", tokens_in
        )

    def _rate(self, way: str, tokens_in: int) -> float:
        """Some models charge more per token once the prompt is long."""
        base = f"{way}_cost_per_token"
        rate = self.table.get(base) or 0.0
        for name, value in self.table.items():
            long = re.fullmatch(rf"{base}_above_(\d+)k_tokens", name)
            if long and value and tokens_in > int(long[1]) * 1000:
                rate = max(rate, value)
        return rate


def _per_million(dollars_in: float, dollars_out: float) -> Price:
    return Price(
        {"input_cost_per_token": dollars_in / 1e6, "output_cost_per_token": dollars_out / 1e6}
    )


def price_of(model: str, embedding: bool = False) -> Price:
    import litellm

    if listed := AISA_PRICES.get(model.removeprefix("openai/")):
        return _per_million(*listed)
    for name in (model, model.removeprefix("openai/"), f"openai/{model}"):
        table = litellm.model_cost.get(name) or {}
        if table.get("input_cost_per_token") and (embedding or table.get("output_cost_per_token")):
            return Price(table)
    dollars_in, dollars_out = number("COURT_PRICE_IN", 0), number("COURT_PRICE_OUT", 0)
    if dollars_in and dollars_out:
        return _per_million(dollars_in, dollars_out)
    raise UnknownPrice(
        "The price of the model is unknown, so the court will not call it. "
        "Set COURT_PRICE_IN and COURT_PRICE_OUT."
    )


def worst_cost(kwargs: dict[str, Any]) -> float:
    """The most one attempt can cost. A token is at least one byte, so bytes bound tokens."""
    embedding = "input" in kwargs and "messages" not in kwargs
    price = price_of(str(kwargs.get("model") or ""), embedding)
    sent = [kwargs.get(k) for k in ("messages", "input", "tools", "functions", "response_format")]
    sent = [s.model_json_schema() if hasattr(s, "model_json_schema") else s for s in sent]
    size = len(json.dumps(sent, default=str, ensure_ascii=False).encode(errors="replace")) + 100
    if embedding:
        return price.cost(size, 0)
    limit = (
        kwargs.get("max_completion_tokens")
        or kwargs.get("max_tokens")
        or price.table.get("max_output_tokens")
    )
    if not limit:
        raise UnknownPrice("The call has no limit on its answer, so its price is unknown.")
    return price.cost(size, int(limit) * int(kwargs.get("n") or 1))


def real_cost(model: str, answer: Any, embedding: bool = False) -> float | None:
    """What the provider's own count comes to, or None when it did not say."""
    usage = getattr(answer, "usage", None)
    tokens_in = getattr(usage, "prompt_tokens", 0) or 0
    tokens_out = getattr(usage, "completion_tokens", 0) or 0
    total = getattr(usage, "total_tokens", 0) or 0
    if not (tokens_in or tokens_out):
        return None
    return price_of(model, embedding).cost(tokens_in, max(tokens_out, total - tokens_in))


# --- Paid calls ----------------------------------------------------------------------


def completion(**kwargs: Any) -> Any:
    """litellm.completion, paid for. Retries are made here, so each one is accounted for."""
    watch()
    import litellm

    retry_on = (litellm.Timeout, litellm.APIConnectionError, litellm.InternalServerError,
                litellm.RateLimitError, litellm.ServiceUnavailableError)  # fmt: skip
    attempts = 1 + int(kwargs.pop("num_retries", 0) or 0)
    waiting = [secrets.token_hex(16) for _ in range(attempts)]
    reserve(worst_cost(kwargs), list(waiting))
    try:
        while True:
            call = waiting.pop(0)
            try:
                answer = litellm.completion(
                    **kwargs, num_retries=0, max_retries=0, litellm_call_id=call
                )
            except retry_on:
                if not waiting:
                    raise
            else:
                settle(call, real_cost(kwargs["model"], answer))
                return answer
    finally:
        release(waiting)  # a failed attempt keeps its reservation: nobody knows its usage


_watching = threading.Lock()
_watcher: Any = None


def watch() -> None:
    """Put every other litellm call in the ledger too, such as the ones Cognee makes.

    Cognee calls litellm's async functions. Their pre-call hook may refuse a call, so those
    are reserved first like our own. A call from completion() is known by its id and is
    not counted again.
    """
    global _watcher
    with _watching:
        if _watcher:
            return
        import litellm
        from litellm.integrations.custom_logger import CustomLogger

        def finish(kwargs, answer) -> None:
            embedding = "embedding" in str(kwargs.get("call_type"))
            settle(kwargs["litellm_call_id"], real_cost(kwargs.get("model", ""), answer, embedding))

        class Watcher(CustomLogger):
            async def async_pre_call_deployment_hook(self, kwargs, call_type):
                if getattr(call_type, "value", "") not in ("acompletion", "aembedding"):
                    raise UnknownPrice("The court does not know the price of this kind of call.")
                reserve(worst_cost(kwargs), [kwargs["litellm_call_id"]])
                # No hidden retries: Cognee's own retry comes back through this hook.
                return {**kwargs, "num_retries": 0, "max_retries": 0}

            def log_success_event(self, kwargs, response_obj, start_time, end_time):
                finish(kwargs, response_obj)

            async def async_log_success_event(self, kwargs, response_obj, start_time, end_time):
                finish(kwargs, response_obj)

        _watcher = Watcher()
        litellm.callbacks.append(_watcher)


def main() -> None:
    rows = spent()
    print(f"Total: ${sum(rows.values()):.4f} of ${total_limit():.2f}")
    for who, dollars in rows.items():
        limit = "" if who == LOCAL else f" of ${device_limit():.2f}"
        print(f"  {who}: ${dollars:.4f}{limit}")


if __name__ == "__main__":
    main()
