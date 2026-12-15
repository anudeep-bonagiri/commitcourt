"""Who may do what to the court, and how often. An ASGI middleware in front of the API.

With neither COURT_PROXY_SECRET nor COURT_PRESENTER_KEY set this is local development and
no request is blocked. Money is limited in court/budget.py either way.
"""

import asyncio
import hashlib
import hmac
import ipaddress
import json
import secrets
import time
from collections import defaultdict, deque
from uuid import UUID

from starlette.concurrency import run_in_threadpool

from court import budget
from court.config import configure
from court.errors import CourtError

COOKIE = "court_device"
COOKIE_SECONDS = 30 * budget.DAY
VOTE, CLERK, ARRAIGN, CLOSE = "/api/vote", "/api/clerk", "/api/arraign", "/api/close"
OPEN = (VOTE, CLERK)  # every other change is the presenter's
PAID = (CLERK, ARRAIGN, "/api/appeal")
TRIAL_IS_IDLE = ("voting", "closed", "failed")
MIN_KEY = 16
MINUTE, HOUR = 60, 3600
BODY_SECONDS = 10
FREE_WRONG_KEYS = 3
LIMITS = {
    "COURT_CLERK_PER_MINUTE": 5,
    "COURT_CLERK_PER_DAY": 40,
    "COURT_CLERK_ALL_PER_DAY": 200,
    "COURT_VOTES_PER_MINUTE": 30,
    "COURT_MAX_BODY": 8192,
    "COURT_PAID_JOBS": 3,
    "COURT_JOB_WAIT_SECONDS": 20,
    # A whole venue can share one address, so these are generous.
    "COURT_ADDRESS_DEVICES_PER_HOUR": 300,
    "COURT_ADDRESS_PAID_PER_HOUR": 300,
    "COURT_ADDRESS_READS_PER_MINUTE": 6000,
    "COURT_WRONG_KEYS_PER_MINUTE": 10,
}


class Refused(Exception):
    def __init__(self, status: int, detail: str, retry_after: int | None = None):
        self.status, self.detail, self.retry_after = status, detail, retry_after


class Recent:
    """Counts in memory, for what is too frequent or too unimportant to write down."""

    def __init__(self) -> None:
        self._times: dict[str, deque[float]] = defaultdict(deque)

    def add(self, key: str) -> int:
        """Count one more, and return how many there were in the last minute."""
        now = time.monotonic()
        if len(self._times) > 10_000:
            self._times = defaultdict(
                deque, {k: t for k, t in self._times.items() if t and t[-1] > now - MINUTE}
            )
        times = self._times[key]
        while times and times[0] <= now - MINUTE:
            times.popleft()
        times.append(now)
        return len(times)


def install(app, room) -> None:
    """Add the guard. Raises here, at import, so a bad setup cannot start serving."""
    proxy, key = budget.setting("COURT_PROXY_SECRET"), budget.setting("COURT_PRESENTER_KEY")
    if proxy and len(key) < MIN_KEY:
        raise RuntimeError(
            f"COURT_PROXY_SECRET is set, so COURT_PRESENTER_KEY needs {MIN_KEY} characters or more."
        )
    limits = {name: budget.number(name, default) for name, default in LIMITS.items()}
    budget.total_limit(), budget.device_limit(), budget.kept_for_trials()  # refuse to start on a limit that is no number
    app.add_middleware(Guard, room=room, proxy=proxy, key=key, limits=limits)


def _same(given: str | None, wanted: str) -> bool:
    return hmac.compare_digest((given or "").encode("latin-1"), wanted.encode())


def _header(scope, name: str) -> str | None:
    """The header, when it was sent exactly once."""
    found = [v.decode("latin-1") for k, v in scope["headers"] if k == name.encode()]
    return found[0] if len(found) == 1 else None


class Guard:
    def __init__(self, app, room, proxy: str, key: str, limits: dict[str, float]):
        self.app, self.room = app, room
        self.proxy, self.key, self.limits = proxy, key, limits
        self.recent = Recent()
        self.jobs = 0  # paid requests being answered, without the trial
        self.presenter_waits = 0
        self.arraigning = asyncio.Lock()
        self._signing_key = b""

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            await run_in_threadpool(self._watch)
        path = scope.get("path", "")
        if scope["type"] == "http" and self.proxy:
            if not _same(_header(scope, "x-court-proxy"), self.proxy):
                return await self._refuse(send, 403, "This address is not open to the public.")
        if scope["type"] != "http" or not (path == "/api" or path.startswith("/api/")):
            return await self.app(scope, receive, send)
        if not (self.proxy or self.key):
            return await self.app(scope, receive, send)
        headers: list[tuple[bytes, bytes]] = [(b"cache-control", b"no-store")]

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                message = {**message, "headers": [*message.get("headers", []), *headers]}
            await send(message)

        try:
            await self._serve(scope, receive, send_with_headers, headers)
        except Refused as no:
            if no.retry_after:
                headers.append((b"retry-after", str(no.retry_after).encode()))
            await self._refuse(send_with_headers, no.status, no.detail)
        except CourtError as error:  # the budget's own refusals
            await self._refuse(send_with_headers, error.status, str(error))

    @staticmethod
    def _watch() -> None:
        """Before Cognee makes its first call. It reads its settings at import, so those first."""
        configure()
        budget.watch()

    @staticmethod
    async def _refuse(send, status: int, detail: str) -> None:
        body = json.dumps({"detail": detail}).encode()
        kind = [(b"content-type", b"application/json"), (b"content-length", b"%d" % len(body))]
        await send({"type": "http.response.start", "status": status, "headers": kind})
        await send({"type": "http.response.body", "body": body})

    # --- The order of the checks ---

    async def _serve(self, scope, receive, send, headers) -> None:
        address, path = self._address(scope), scope["path"]
        reading = scope["method"] in ("GET", "HEAD")
        # Whoever holds the key is never counted or locked out with the rest of the Wi-Fi.
        presenter = self._is_presenter(scope)
        if not (reading or presenter or path in OPEN):
            await self._refuse_key(address)
        if (
            reading
            and not presenter
            and self.recent.add(f"read:{address}") > self.limits["COURT_ADDRESS_READS_PER_MINUTE"]
        ):
            raise Refused(429, "Too many requests from this address, try again soon.", MINUTE)

        body = await self._read_body(scope, receive)
        device, cookie = self._device(scope)
        if cookie and (path == "/api/state" or not reading):
            headers.append((b"set-cookie", cookie))
        if reading:
            return await self.app(scope, self._replay(body, receive), send)
        if path == VOTE:
            if not presenter:
                limit = (f"vote:{device}", "COURT_VOTES_PER_MINUTE", MINUTE)
                self._count(device, address, [limit])
            body = self._own_vote(body, device)
            scope = self._resized(scope, body)
        receive = self._replay(body, receive)
        if path in PAID or path == CLOSE:
            return await self._paid(scope, receive, send, device, address, presenter)
        await self.app(scope, receive, send)

    # --- Who is asking ---

    def _address(self, scope) -> str:
        """Who is asking, hashed. The header is believed only because the proxy proved itself."""
        raw = _header(scope, "x-court-client") if self.proxy else (scope.get("client") or [""])[0]
        try:
            ip = ipaddress.ip_address((raw or "").strip())
            ip = getattr(ip, "ipv4_mapped", None) or ip
            # One IPv6 customer owns at least a /64, so that counts as one address.
            raw = str(ip) if ip.version == 4 else str(ipaddress.ip_network((ip, 64), strict=False))
        except ValueError:
            raw = "unknown"
        return self._sign(f"address/{raw}")[:16]

    def _is_presenter(self, scope) -> bool:
        return bool(self.key) and _same(_header(scope, "x-court-key"), self.key)

    async def _refuse_key(self, address: str) -> None:
        wrong = self.recent.add(f"key:{address}")
        if wrong > self.limits["COURT_WRONG_KEYS_PER_MINUTE"]:
            raise Refused(429, "Too many wrong presenter keys, try again in a minute.", MINUTE)
        if wrong > FREE_WRONG_KEYS:
            await asyncio.sleep(min(0.25 * 2 ** (wrong - FREE_WRONG_KEYS - 1), 4))
        raise Refused(403, "Only the presenter can do this, with the presenter key.")

    def _sign(self, text: str) -> str:
        self._signing_key = self._signing_key or budget.signing_key()
        return hmac.new(self._signing_key, text.encode(), hashlib.sha256).hexdigest()

    def _device(self, scope) -> tuple[str, bytes | None]:
        """The device's public name, and a cookie to set when it had no valid one."""
        sent = b"; ".join(v for k, v in scope["headers"] if k == b"cookie").decode("latin-1")
        for part in sent.split(";"):
            name, _, value = part.strip().partition("=")
            ident, _, signature = value.partition(".")
            if name == COOKIE and _same(signature, self._sign(f"cookie/{ident}")):
                return self._name(ident), None
        ident = secrets.token_hex(16)
        cookie = (
            f"{COOKIE}={ident}.{self._sign(f'cookie/{ident}')}; Max-Age={COOKIE_SECONDS}; "
            "Path=/; HttpOnly; SameSite=Lax"
        )
        # Behind the proxy the browser speaks https. A browser drops a Secure cookie on plain
        # http, and then every tap would be a new voter.
        if self.proxy or scope.get("scheme") == "https":
            cookie += "; Secure"
        return self._name(ident), cookie.encode()

    def _name(self, ident: str) -> str:
        """What the ledger calls a device, so that it never holds a cookie."""
        return "device-" + self._sign(f"name/{ident}")[:16]

    # --- The body ---

    async def _read_body(self, scope, receive) -> bytes:
        most = self.limits["COURT_MAX_BODY"]
        too_big = Refused(413, f"The request is too large, the limit is {int(most)} bytes.")
        declared = _header(scope, "content-length") or ""
        if declared.isdecimal() and len(declared) < 20 and int(declared) > most:
            raise too_big
        body = b""
        try:
            async with asyncio.timeout(BODY_SECONDS):
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        raise Refused(400, "The request was cut off.")
                    body += message.get("body", b"")
                    if len(body) > most:
                        raise too_big
                    if not message.get("more_body"):
                        return body
        except TimeoutError:
            raise Refused(408, "The request took too long to arrive.") from None

    @staticmethod
    def _replay(body: bytes, receive):
        waiting = [{"type": "http.request", "body": body, "more_body": False}]

        async def replay():
            return waiting.pop() if waiting else await receive()

        return replay

    @staticmethod
    def _resized(scope, body: bytes):
        kept = [
            (k, v)
            for k, v in scope["headers"]
            if k not in (b"content-length", b"transfer-encoding")
        ]
        return {**scope, "headers": [*kept, (b"content-length", str(len(body)).encode())]}

    def _own_vote(self, body: bytes, device: str) -> bytes:
        """The voter is the device, whatever id was sent, so one cookie is one vote per trial."""
        try:
            vote = json.loads(body)
        except (ValueError, RecursionError):
            return b"{}"  # the API explains what is missing
        if isinstance(vote, dict):
            vote["voter"] = str(UUID(self._sign(f"voter/{device}")[:32]))
        return json.dumps(vote).encode()

    # --- How often, and how much at once ---

    def _count(self, device: str, address: str, limits: list[tuple[str, str, int]]) -> None:
        new = (f"new:{address}", self.limits["COURT_ADDRESS_DEVICES_PER_HOUR"], HOUR)
        full = budget.take([(b, self.limits[name], s) for b, name, s in limits], device, new)
        if not full:
            return
        bucket, seconds = full
        said = {
            "vote": "You are voting too often, slow down a little.",
            "clerk-minute": "The clerk needs a moment, ask again in a minute.",
            "clerk-day": "You have asked the clerk all the questions one device gets in a day.",
            "clerk-all": "The clerk has answered all the questions for today.",
            "new": "Too many new devices from this address, try again later.",
            "paid": "Too many requests from this address, try again later.",
        }
        raise Refused(429, said[bucket.partition(":")[0]], seconds)

    def _trial_runs(self) -> bool:
        trial = self.room.trial()
        return bool(trial) and trial.phase not in TRIAL_IS_IDLE

    async def _paid(self, scope, receive, send, device, address, presenter) -> None:
        path = scope["path"]
        keep = budget.kept_for_trials() if path == CLERK else 0
        if path != CLOSE:  # a vote can always be closed: the verdict needs no money
            with budget.paid_by(device, keep):
                budget.check(device)
        await self._take_slot(presenter)
        try:
            limits = [(f"paid:{address}", "COURT_ADDRESS_PAID_PER_HOUR", HOUR)]
            if path == CLERK:
                limits += [
                    ("clerk-all", "COURT_CLERK_ALL_PER_DAY", budget.DAY),
                    (f"clerk-minute:{device}", "COURT_CLERK_PER_MINUTE", MINUTE),
                    (f"clerk-day:{device}", "COURT_CLERK_PER_DAY", budget.DAY),
                ]
            if not presenter:
                self._count(device, address, limits)
            if path == ARRAIGN:
                return await self._arraign(scope, receive, send, device)
            if path == CLOSE:  # whoever started the trial pays for its ruling
                return await self.app(scope, receive, send)
            with budget.paid_by(device, keep):
                await self.app(scope, receive, send)
        finally:
            self.jobs -= 1

    async def _take_slot(self, presenter: bool) -> None:
        """Never more than the allowed jobs at once. The presenter waits for the next free one."""
        until = time.monotonic() + (self.limits["COURT_JOB_WAIT_SECONDS"] if presenter else 0)
        self.presenter_waits += presenter
        try:
            while True:
                trial = await run_in_threadpool(self._trial_runs)
                # From here to the return nothing is awaited, so two requests cannot both fit.
                first = presenter or not self.presenter_waits
                if first and self.jobs + trial < self.limits["COURT_PAID_JOBS"] - (not presenter):
                    self.jobs += 1
                    return
                if time.monotonic() >= until:
                    raise Refused(429, "The court is busy, try again in a few seconds.", 5)
                await asyncio.sleep(0.1)
        finally:
            self.presenter_waits -= presenter

    async def _arraign(self, scope, receive, send, device: str) -> None:
        """The trial's threads start before the answer is back, so name the payer first."""
        status = 0

        async def note_status(message):
            nonlocal status
            status = message.get("status", status)
            await send(message)

        async with self.arraigning:
            before = budget.trial_paid_by(device)
            try:
                await self.app(scope, receive, note_status)
            finally:
                if not 200 <= status < 300:
                    budget.trial_paid_by(before)
